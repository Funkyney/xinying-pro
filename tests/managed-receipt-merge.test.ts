import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";
import { AiStore } from "../src/main/ai/store";
import { compareManagedBackupReceipts, compareManagedBackupReceiptParents, createManagedDataBackup, inspectManagedDataBackup, stageManagedDataRecovery, stageManagedDataRecoveryWithCurrentReceipts, type ManagedBackupControl } from "../src/main/managed-data-backup";
import { prepareManagedReceiptParents } from "../src/main/managed-receipt-parents";
import { compareManagedReceiptDatabases, managedReceiptDatabaseRevision, MANAGED_RECEIPT_LIMITS } from "../src/main/managed-receipt-comparison";
import { overlayManagedReceiptDatabases, type ManagedReceiptMergeSelection } from "../src/main/managed-receipt-merge";

const early = "2026-11-27T00:00:00.000Z", later = "2026-11-28T00:00:00.000Z";
const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

describe("explicit current-receipt preservation in a new held recovery copy", () => {
  let root: string, source: string, archive: string, destination: string, database: XinyingDatabase, conversationId: string, abort: AbortController, control: ManagedBackupControl;
  const readers: Sqlite.Database[] = [];
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-receipt-merge-"));
    source = path.join(root, "source"); archive = path.join(root, "archive"); destination = path.join(root, "held-recovery");
    database = new XinyingDatabase(createAppPaths(source).databasePath);
    database.db.prepare("INSERT INTO projects (id,name,platform_workspace_id,platform_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("project-1", "Synthetic project", "workspace-1", "official-project-1", early, early);
    const store = new AiStore(database, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    conversationId = store.create("project-1").conversation.id;
    database.db.exec("CREATE TABLE ai_audio_transcriptions (request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL)");
    database.db.prepare("INSERT INTO portrait_assets (id,name,file_path,mime_type,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("portrait-1", "Synthetic portrait", "synthetic-portrait.png", "image/png", early, early);
    abort = new AbortController(); control = { signal: abort.signal, assertIdle() {} };
  });
  afterEach(() => {
    for (const reader of readers.splice(0)) if (reader.open) reader.close();
    if (database.db.open) database.close();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-receipt-merge-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  function job(id = "job-1", patch: Record<string, unknown> = {}) {
    const values = { id, kind: "generation", project_id: "project-1", status: "submitting", parameters_json: "{}", created_at: early, updated_at: early, ...patch };
    const names = Object.keys(values);
    database.db.prepare(`INSERT INTO jobs (${names.join(",")}) VALUES (${names.map(name => `@${name}`).join(",")})`).run(values);
  }
  function submission(id = "submission-1", jobIds = ["job-1"]) {
    const data = { id, conversationId, planId: `plan-${id}`, planRevision: 1, requestId: `request-${id}`, target: { localProjectId: "project-1" },
      count: 1, status: "attention", stage: "submitting", generationJobIds: jobIds, authorizationJobIds: [], jobs: [], updatedAt: early };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?,?,?,?,?,?,?,?)")
      .run(id, conversationId, data.planId, 1, "project-1", data.status, JSON.stringify(data), JSON.stringify({ prompt: "private saved plan" }));
    for (const jobId of jobIds) database.db.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run(id, jobId);
  }
  function audio() {
    database.db.prepare("INSERT INTO ai_audio_transcriptions VALUES (?,?,?)").run("audio-1", conversationId, JSON.stringify({ connectionKey: "private connection", receipt: {
      requestId: "audio-1", conversationId, status: "unknown", updatedAt: early, segments: [{ index: 0, status: "unknown", text: "private transcript" }] } }));
  }
  function execution() {
    database.db.prepare("INSERT INTO ai_executions VALUES (?,?,?)").run("execution-1", conversationId, JSON.stringify({ id: "execution-1", conversationId,
      status: "interrupted", updatedAt: early, modelRequests: { attempted: 1, unknown: 1, pending: 0 } }));
  }
  async function backup() { return createManagedDataBackup(source, archive, control); }
  async function select(token: string): Promise<ManagedReceiptMergeSelection> {
    const result = await compareManagedBackupReceipts(archive, token, database.db, control);
    return { backupLedgerToken: result.backupLedgerToken, currentLedgerToken: result.currentLedgerToken };
  }
  function open(file = path.join(destination, "xinying.sqlite3")) {
    const value = new Sqlite(file, { fileMustExist: true }); value.pragma("foreign_keys = ON"); readers.push(value); return value;
  }
  async function candidate(token: string) { await stageManagedDataRecovery(archive, destination, token, control); return open(); }
  function tokens(staged: Sqlite.Database) {
    const { backupLedgerToken, currentLedgerToken } = compareManagedReceiptDatabases(staged, database.db, () => undefined);
    return { backupLedgerToken, currentLedgerToken };
  }

  function newParentBundle() {
    database.db.prepare("INSERT INTO projects (id,name,platform_workspace_id,platform_project_id,portrait_ids_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("project-new", "Private new project name", "workspace-new", "official-project-new", JSON.stringify(["official-portrait-new"]), later, later);
    database.db.prepare("INSERT INTO platform_portraits (id,display_name,preview_url,platform_asset_id,workspace_id,last_seen_at) VALUES (?,?,?,?,?,?)")
      .run("official-portrait-new", "Private official portrait", "https://private.invalid/preview", "official-asset-new", "workspace-new", later);
    database.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)")
      .run("shared-new", "Private shared name", "C:/private/shared.png", "image/png", 10, "a".repeat(64), later, later);
    database.db.prepare("INSERT INTO reference_assets (id,project_id,source_shared_media_id,name,file_path,mime_type,file_size,position,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run("reference-new", "project-new", "shared-new", "Private reference name", "C:/private/reference.png", "image/png", 10, 0, "a".repeat(64), later);
    database.db.prepare("INSERT INTO portrait_assets (id,name,file_path,mime_type,source_reference_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("portrait-new", "Private local portrait", "C:/private/portrait.png", "image/png", "reference-new", later, later);
    const data = { id: "conversation-new", title: "Private new conversation", projectId: "project-new", engineThreadId: "private-thread-new",
      workspace: { root: "C:/private/workspace", mode: "full-access", cloudAnalysis: true, platformUpload: true }, draft: "Private new draft", createdAt: later, updatedAt: later };
    database.db.prepare("INSERT INTO ai_conversations VALUES (?,?,?)").run(data.id, JSON.stringify(data), later);
    for (const messageId of ["z-message-new", "message-new", "a-message-new"]) database.db.prepare("INSERT INTO ai_messages VALUES (?,?,?,?)")
      .run(messageId, data.id, JSON.stringify({ id: messageId, conversationId: data.id, role: "user", text: "Private new message", status: "completed", createdAt: later }), later);
    database.db.prepare("INSERT INTO ai_generation_plans VALUES (?,?,?)").run(data.id, 1, JSON.stringify({ id: "plan-new", conversationId: data.id, target: { localProjectId: "project-new" }, manifest: { prompt: "Private plan prompt" } }));
    database.db.prepare("INSERT INTO ai_generation_plan_backups VALUES (?,?,?,?)").run("plan-backup-new", data.id, later, JSON.stringify({ project: { id: "project-new" }, private: "Private backup" }));
    database.db.prepare("INSERT INTO studio_handoffs VALUES (?,?,?,?)").run("project-new", 1, "handoff-new", JSON.stringify({ private: "Private handoff" }));
    job("job-new", { project_id: "project-new", portrait_id: "portrait-new", status: "running", platform_task_id: "official:99" });
    database.db.prepare("INSERT INTO job_events (job_id,level,code,message,created_at) VALUES (?,?,?,?,?)").run("job-new", "info", "SYNTHETIC", "Private event", later);
    database.db.prepare("INSERT INTO platform_results (id,project_id,job_id,created_at,last_seen_at) VALUES (?,?,?,?,?)").run("result-new", "project-new", "job-new", later, later);
    database.db.prepare("INSERT INTO ai_executions VALUES (?,?,?)").run("execution-new", data.id, JSON.stringify({ id: "execution-new", conversationId: data.id, status: "interrupted", updatedAt: later, modelRequests: { attempted: 1, unknown: 1, pending: 0 } }));
    return data;
  }

  it("previews and explicitly preserves new parent bundles without activating grants or touching source files", async () => {
    const saved = await backup(); newParentBundle();
    const revision = managedReceiptDatabaseRevision(database.db), originalHash = hash(path.join(archive, "payload/xinying.sqlite3"));
    database.db.pragma("query_only = ON");
    const preview = await compareManagedBackupReceiptParents(archive, saved.token, database.db, control);
    expect(preview).toMatchObject({ policy: "preserve-missing-current-records", records: 14, permitsActivation: false, requiresPermissionRevalidation: true, requiresFileReconciliation: true, requiresPlatformRevalidation: true });
    expect([...new Set(preview.additions.map(entry => entry.table))].sort()).toEqual(["projects", "portrait_assets", "platform_portraits", "shared_media_assets", "reference_assets", "ai_conversations", "ai_messages", "ai_generation_plans", "ai_generation_plan_backups", "studio_handoffs", "platform_results", "job_events"].sort());
    for (const secret of ["Private new", "C:/private", "private.invalid", "full-access", "private-thread-new", "Private plan", "Private backup", "Private handoff", "Private event"]) expect(JSON.stringify(preview)).not.toContain(secret);
    expect(fs.existsSync(destination)).toBe(false); expect(managedReceiptDatabaseRevision(database.db)).toBe(revision);
    const result = await stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db,
      { backupLedgerToken: preview.backupLedgerToken, currentLedgerToken: preview.currentLedgerToken, parentToken: preview.token }, control);
    const staged = open();
    for (const table of ["projects", "portrait_assets", "platform_portraits", "shared_media_assets", "reference_assets", "ai_conversations", "ai_messages", "ai_generation_plans", "ai_generation_plan_backups", "studio_handoffs", "platform_results", "job_events"]) {
      expect(staged.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).toEqual(database.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    }
    expect(result.receiptMerge).toMatchObject({ parentPreservation: { token: preview.token, records: 14, permitsActivation: false }, after: { counts: { currentOnly: 0, changed: 0 }, permitsActivation: false } });
    expect(staged.prepare("PRAGMA foreign_key_check").get()).toBeUndefined(); expect(managedReceiptDatabaseRevision(database.db)).toBe(revision);
    staged.close(); expect(hash(path.join(destination, "xinying.sqlite3"))).toBe(result.databaseSha256);
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-receipts.json"), "utf8")); expect(proof.parentPreservation.token).toBe(preview.token);
    expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(originalHash); expect(await inspectManagedDataBackup(archive, control)).toEqual(saved);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });

  it("retains strict default behavior without explicit parent selection", async () => {
    const saved = await backup(); newParentBundle(); const selected = await select(saved.token);
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db, selected, control)).rejects.toThrow(/关联不完整/);
    expect(open().prepare("SELECT 1 FROM projects WHERE id = 'project-new'").get()).toBeUndefined();
  });

  it("preserves message history with adjacent 64-bit source ordinals beyond JS safe integers", async () => {
    const saved = await backup(); newParentBundle();
    const order = ["z-message-new", "a-message-new", "message-new"];
    for (const [index, messageId] of order.entries()) database.db.prepare("UPDATE ai_messages SET rowid = ? WHERE id = ?").run(9007199254740992n + BigInt(index), messageId);
    const preview = await compareManagedBackupReceiptParents(archive, saved.token, database.db, control);
    await stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db,
      { backupLedgerToken: preview.backupLedgerToken, currentLedgerToken: preview.currentLedgerToken, parentToken: preview.token }, control);
    expect(open().prepare("SELECT id FROM ai_messages ORDER BY rowid").all()).toEqual(order.map(id => ({ id })));
    expect(database.db.prepare("SELECT rowid AS ordinal FROM ai_messages ORDER BY rowid").safeIntegers(true).all()).toEqual(order.map((_, index) => ({ ordinal: 9007199254740992n + BigInt(index) })));
  });

  it.each(["draft", "message", "message-order", "reference", "parent-link"])("rejects a stale parent preview before creating a directory: %s", async scenario => {
    const saved = await backup(); newParentBundle(); const preview = await compareManagedBackupReceiptParents(archive, saved.token, database.db, control);
    if (scenario === "draft") database.db.exec("UPDATE ai_conversations SET data_json = json_set(data_json, '$.draft', 'Changed draft') WHERE id = 'conversation-new'");
    if (scenario === "message") database.db.exec("UPDATE ai_messages SET data_json = json_set(data_json, '$.text', 'Changed message')");
    if (scenario === "message-order") database.db.exec("UPDATE ai_messages SET rowid = 100 WHERE id = 'z-message-new'");
    if (scenario === "reference") database.db.exec("UPDATE reference_assets SET position = 2");
    if (scenario === "parent-link") database.db.exec("UPDATE jobs SET portrait_id = NULL WHERE id = 'job-new'");
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db,
      { backupLedgerToken: preview.backupLedgerToken, currentLedgerToken: preview.currentLedgerToken, parentToken: preview.token }, control)).rejects.toThrow(/关联对象与选定版本/);
    expect(fs.existsSync(destination)).toBe(false);
  });

  it.each(["missing-shared", "missing-portrait", "missing-project", "invalid-conversation", "invalid-message", "invalid-plan", "schema", "oversize"])("rejects broken parent bundles without exporting private contents: %s", async scenario => {
    const saved = await backup(); newParentBundle();
    if (scenario === "missing-shared") database.db.exec("PRAGMA foreign_keys=OFF; DELETE FROM shared_media_assets; PRAGMA foreign_keys=ON");
    if (scenario === "missing-portrait") database.db.exec("DELETE FROM platform_portraits");
    if (scenario === "missing-project") database.db.exec("PRAGMA foreign_keys=OFF; DELETE FROM projects WHERE id='project-new'; PRAGMA foreign_keys=ON");
    if (scenario === "invalid-conversation") database.db.exec("UPDATE ai_conversations SET data_json = json_set(data_json,'$.id','wrong') WHERE id='conversation-new'");
    if (scenario === "invalid-message") database.db.exec("UPDATE ai_messages SET data_json = json_set(data_json,'$.conversationId','wrong')");
    if (scenario === "invalid-plan") database.db.exec("UPDATE ai_generation_plans SET data_json = json_set(data_json,'$.conversationId','wrong')");
    if (scenario === "schema") database.db.exec("ALTER TABLE ai_messages ADD COLUMN private_extra TEXT");
    if (scenario === "oversize") database.db.prepare("UPDATE ai_messages SET data_json = ?").run("private secret".repeat(400_000));
    await expect(compareManagedBackupReceiptParents(archive, saved.token, database.db, control)).rejects.toThrow(/恢复关联/);
    expect(fs.existsSync(destination)).toBe(false);
  });

  it("rolls back imported parents if a later receipt link check fails", async () => {
    const saved = await backup(); newParentBundle(); submission("submission-new", ["missing-job"]);
    const staged = await candidate(saved.token), selected = tokens(staged), preview = prepareManagedReceiptParents(staged, database.db, () => undefined).report;
    expect(() => overlayManagedReceiptDatabases(staged, database.db, { ...selected, parentToken: preview.token }, () => undefined)).toThrow(/关联不完整/);
    expect(staged.prepare("SELECT count(*) AS count FROM ai_messages").get()).toEqual({ count: 0 });
    expect(staged.prepare("SELECT 1 FROM projects WHERE id='project-new'").get()).toBeUndefined(); expect(staged.inTransaction).toBe(false);
  });

  it("cannot execute a prepared parent import outside the owned receipt transaction", async () => {
    const saved = await backup(); newParentBundle(); const staged = await candidate(saved.token), prepared = prepareManagedReceiptParents(staged, database.db, () => undefined);
    expect(() => prepared.beforeReceipts()).toThrow(/候选回执事务/); expect(() => prepared.afterReceipts()).toThrow(/候选回执事务/);
    expect(() => prepared.verify()).toThrow(); expect(staged.prepare("SELECT 1 FROM projects WHERE id='project-new'").get()).toBeUndefined();
  });

  it.each(["cancel", "current-write", "target-write", "external-write"])("refuses concurrent parent inspection changes and releases owned read transactions: %s", async scenario => {
    const saved = await backup(); newParentBundle(); const staged = await candidate(saved.token); let changed = false, checks = 0;
    const other = new Sqlite(database.db.name); readers.push(other);
    expect(() => prepareManagedReceiptParents(staged, database.db, () => {
      checks++;
      if (changed || !staged.inTransaction || !database.db.inTransaction || scenario === "external-write" && checks < 20) return; changed = true;
      if (scenario === "cancel") throw Error("synthetic parent cancellation");
      if (scenario === "current-write") database.db.exec("UPDATE ai_conversations SET data_json = json_set(data_json,'$.draft','Changed during inspection') WHERE id='conversation-new'");
      if (scenario === "target-write") staged.exec("UPDATE projects SET name = 'Changed during inspection'");
      if (scenario === "external-write") other.exec("UPDATE projects SET name = 'External WAL commit' WHERE id='project-new'");
    })).toThrow(/cancellation|变化/);
    expect(changed).toBe(true); expect(staged.inTransaction).toBe(false); expect(database.db.inTransaction).toBe(false);
    expect(staged.prepare("SELECT name FROM projects").get()).toEqual({ name: "Synthetic project" });
  });

  it("rejects conflicting existing identities rather than overwriting them under parent opt-in", async () => {
    job(); const saved = await backup(), staged = await candidate(saved.token);
    database.db.exec("UPDATE projects SET platform_project_id = 'different-binding'");
    expect(() => prepareManagedReceiptParents(staged, database.db, () => undefined)).toThrow(/身份冲突/);
    expect(staged.prepare("SELECT platform_project_id FROM projects").get()).toEqual({ platform_project_id: "official-project-1" });
  });

  it("preserves accepted receipts, exact full rows, cleared transcripts and unknown work without enabling recovery", async () => {
    job("job-1", { parameters_json: JSON.stringify({ officialAttempt: { state: "sending", body: { prompt: "private prompt" } } }) });
    job("backup-only", { status: "queued" }); submission(); audio(); execution();
    database.db.exec("CREATE TABLE fixture_grants (id TEXT PRIMARY KEY, grant_value TEXT); INSERT INTO fixture_grants VALUES ('permission','old-grant')");
    const saved = await backup(), archiveHash = hash(path.join(archive, "payload/xinying.sqlite3"));
    database.db.prepare("UPDATE jobs SET status = 'running', platform_task_id = 'official:91', platform_execution_id = '91', parameters_json = ?, output_url = ?, updated_at = ? WHERE id = 'job-1'")
      .run(JSON.stringify({ officialReceipt: { taskId: 91, eventId: 92, projectId: "official-project", sessionId: "official-session" } }), "https://private.invalid/original.mov", later);
    job("current-only", { status: "needs-human", parameters_json: JSON.stringify({ officialAttempt: { state: "sending" } }) });
    database.db.exec("DELETE FROM jobs WHERE id = 'backup-only'; UPDATE fixture_grants SET grant_value = 'new-grant'");
    database.db.prepare("UPDATE ai_generation_submissions SET status = 'submitted', data_json = json_set(data_json, '$.status', 'submitted', '$.stage', 'finished', '$.updatedAt', ?)").run(later);
    database.db.prepare("UPDATE ai_audio_transcriptions SET data_json = json_set(data_json, '$.receipt.status', 'completed', '$.receipt.segments[0].status', 'completed', '$.receipt.segments[0].text', '', '$.receipt.textClearedAt', ?)").run(later);
    const selected = await select(saved.token), revision = managedReceiptDatabaseRevision(database.db);
    database.db.pragma("query_only = ON");
    const report = await stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db, selected, control), staged = open();
    expect(report).toMatchObject({ backupId: saved.id, permitsActivation: false, activation: "review-required-no-replay", receiptMerge: {
      policy: "explicit-current-overlap-keep-backup-only", after: { permitsActivation: false, counts: { currentOnly: 0, changed: 0, backupOnly: 1, unresolvedCurrent: 2 }, requiresReceiptReview: true } } });
    expect(staged.prepare("SELECT * FROM jobs WHERE id = 'job-1'").get()).toEqual(database.db.prepare("SELECT * FROM jobs WHERE id = 'job-1'").get());
    expect(staged.prepare("SELECT id FROM jobs ORDER BY id").all()).toEqual([{ id: "backup-only" }, { id: "current-only" }, { id: "job-1" }]);
    expect(staged.prepare("SELECT data_json FROM ai_audio_transcriptions").get()).toEqual(database.db.prepare("SELECT data_json FROM ai_audio_transcriptions").get());
    expect(staged.prepare("SELECT * FROM fixture_grants").get()).toEqual({ id: "permission", grant_value: "old-grant" });
    expect(managedReceiptDatabaseRevision(database.db)).toBe(revision); expect(database.db.pragma("query_only", { simple: true })).toBe(1);
    expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(archiveHash); expect(await inspectManagedDataBackup(archive, control)).toEqual(saved);
    for (const secret of ["private prompt", "private saved plan", "private transcript", "private connection", "private.invalid", "old-grant", "new-grant"]) expect(JSON.stringify(report)).not.toContain(secret);
    staged.close();
    expect(hash(path.join(destination, "xinying.sqlite3"))).toBe(report.databaseSha256);
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-receipts.json"), "utf8"));
    expect(proof).toMatchObject({ permitsActivation: false, manifestToken: saved.token, database: { sha256: report.databaseSha256, bytes: fs.statSync(path.join(destination, "xinying.sqlite3")).size } });
    expect(proof.intentSha256).toBe(hash(path.join(destination, "managed-recovery-receipts-intent.json")));
    expect(["-wal", "-shm", "-journal"].some(suffix => fs.existsSync(path.join(destination, `xinying.sqlite3${suffix}`)))).toBe(false);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
    const reopened = open(); expect(reopened.prepare("SELECT platform_task_id FROM jobs WHERE id = 'job-1'").get()).toEqual({ platform_task_id: "official:91" });
  });

  it("replaces obsolete links only for overlapping submissions and keeps backup-only submissions and jobs", async () => {
    job("old-job"); job("backup-job"); submission("overlap", ["old-job"]); submission("backup-submission", ["backup-job"]);
    const saved = await backup();
    database.db.exec("DELETE FROM ai_generation_submission_jobs; DELETE FROM ai_generation_submissions WHERE id = 'backup-submission'");
    job("new-job");
    database.db.prepare("UPDATE ai_generation_submissions SET data_json = json_set(data_json, '$.generationJobIds', json(?)) WHERE id = 'overlap'").run(JSON.stringify(["new-job"]));
    database.db.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run("overlap", "new-job");
    const staged = await candidate(saved.token), report = overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined);
    expect(report.removedObsoleteLinks).toBe(1);
    expect(staged.prepare("SELECT * FROM ai_generation_submission_jobs ORDER BY submission_id").all()).toEqual([
      { submission_id: "backup-submission", job_id: "backup-job" }, { submission_id: "overlap", job_id: "new-job" }]);
    expect(staged.prepare("SELECT 1 FROM jobs WHERE id = 'old-job'").get()).toBeTruthy(); expect(report.after.counts.changed).toBe(0);
  });

  it("uses explicit current precedence even if its timestamp is earlier; equality still does not unlock", async () => {
    job("job-1", { updated_at: later }); const saved = await backup();
    database.db.prepare("UPDATE jobs SET updated_at = ?").run(early);
    const selected = await select(saved.token), report = await stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db, selected, control);
    expect(report.receiptMerge.before.differences[0].chronology).toBe("backup-timestamp-later");
    expect(report.receiptMerge.after).toMatchObject({ differences: [], permitsActivation: false });
    expect(open().prepare("SELECT updated_at FROM jobs").get()).toEqual({ updated_at: early });
    expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
  });

  it.each(["manifest", "backup-ledger", "current-ledger"])("rejects stale %s selection before creating a recovery directory", async which => {
    job(); const saved = await backup(), selected = await select(saved.token);
    if (which === "backup-ledger") selected.backupLedgerToken = "0".repeat(64);
    if (which === "current-ledger") database.db.exec("UPDATE jobs SET status = 'needs-human'");
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, destination, which === "manifest" ? "0".repeat(64) : saved.token, database.db, selected, control)).rejects.toThrow(/选定|版本/);
    expect(fs.existsSync(destination)).toBe(false);
  });

  it.each(["project-missing", "project-rebound", "portrait-missing", "portrait-changed", "conversation-missing", "conversation-rebound", "conversation-thread", "conversation-invalid"])("rejects parent reconciliation gap and rolls back: %s", async scenario => {
    job("job-1", { portrait_id: "portrait-1" }); submission(); const saved = await backup(), staged = await candidate(saved.token);
    if (scenario === "project-missing") staged.exec("PRAGMA foreign_keys = OFF; DELETE FROM projects; PRAGMA foreign_keys = ON");
    if (scenario === "project-rebound") database.db.exec("UPDATE projects SET platform_project_id = 'different-project'");
    if (scenario === "portrait-missing") staged.exec("PRAGMA foreign_keys = OFF; DELETE FROM portrait_assets; PRAGMA foreign_keys = ON");
    if (scenario === "portrait-changed") database.db.exec("UPDATE portrait_assets SET file_path = 'different-person.png'");
    if (scenario === "conversation-missing") staged.exec("DELETE FROM ai_conversations");
    if (scenario === "conversation-rebound") database.db.exec("UPDATE ai_conversations SET data_json = json_set(data_json, '$.projectId', 'different-project')");
    if (scenario === "conversation-thread") database.db.exec("UPDATE ai_conversations SET data_json = json_set(data_json, '$.engineThreadId', 'different-thread')");
    if (scenario === "conversation-invalid") database.db.prepare("UPDATE ai_conversations SET data_json = ?").run("private invalid parent content");
    database.db.prepare("UPDATE jobs SET status = 'running', platform_task_id = 'official:71'").run();
    const before = staged.prepare("SELECT * FROM jobs").all();
    expect(() => overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined)).toThrow(/关联不完整|回执保全/);
    expect(staged.prepare("SELECT * FROM jobs").all()).toEqual(before); expect(staged.inTransaction).toBe(false);
  });

  it.each(["unlinked-job", "missing-job", "orphan-link", "orphan-submission"])("rejects inconsistent non-FK submission links atomically: %s", async scenario => {
    job(); submission(); const saved = await backup(), staged = await candidate(saved.token);
    if (scenario === "unlinked-job") database.db.exec("DELETE FROM ai_generation_submission_jobs");
    if (scenario === "missing-job") database.db.exec("DELETE FROM jobs");
    if (scenario === "orphan-link") database.db.exec("INSERT INTO ai_generation_submission_jobs VALUES ('submission-1','missing-job')");
    if (scenario === "orphan-submission") database.db.exec("INSERT INTO ai_generation_submission_jobs VALUES ('missing-submission','job-1')");
    database.db.exec("UPDATE jobs SET status = 'needs-human'");
    expect(() => overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined)).toThrow(/关联不完整/);
    expect(staged.prepare("SELECT status FROM jobs").get()).toEqual({ status: "submitting" }); expect(staged.inTransaction).toBe(false);
  });

  it.each(["coverage", "column", "generated", "trigger", "foreign-keys-off", "unique-conflict"])("refuses unsupported schema or integrity without leaking private SQL: %s", async scenario => {
    job(); const saved = await backup(), staged = await candidate(saved.token);
    if (scenario === "coverage") database.db.exec("DROP TABLE ai_executions");
    if (scenario === "column") database.db.exec("ALTER TABLE jobs ADD COLUMN private_extra TEXT");
    if (scenario === "generated") staged.exec("ALTER TABLE jobs ADD COLUMN private_generated TEXT GENERATED ALWAYS AS (id) VIRTUAL");
    if (scenario === "trigger") staged.exec("CREATE TRIGGER private_trigger BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'private constraint content'); END");
    if (scenario === "foreign-keys-off") staged.pragma("foreign_keys = OFF");
    if (scenario === "unique-conflict") {
      submission("current-submission");
      const currentRow = database.db.prepare("SELECT * FROM ai_generation_submissions").get() as Record<string, unknown>;
      const backupData = { ...JSON.parse(String(currentRow.data_json)), id: "backup-submission" };
      staged.prepare("INSERT INTO ai_generation_submissions VALUES (?,?,?,?,?,?,?,?)").run("backup-submission", conversationId, currentRow.plan_id, 1, "project-1", "attention", JSON.stringify(backupData), "{}");
    }
    const selected = tokens(staged), before = staged.prepare("SELECT * FROM jobs").all();
    expect(() => overlayManagedReceiptDatabases(staged, database.db, selected, () => undefined)).toThrow();
    try { overlayManagedReceiptDatabases(staged, database.db, selected, () => undefined); } catch (error) {
      for (const secret of ["private_extra", "private_generated", "private_trigger", "private constraint content", "UNIQUE constraint"]) expect(String(error)).not.toContain(secret);
    }
    expect(staged.prepare("SELECT * FROM jobs").all()).toEqual(before); expect(staged.inTransaction).toBe(false);
  });

  it("bounds the full copied row, including fields outside the receipt comparison projection", async () => {
    job(); const saved = await backup(), staged = await candidate(saved.token);
    database.db.prepare("UPDATE jobs SET output_url = ?").run("s".repeat(MANAGED_RECEIPT_LIMITS.recordBytes + 1));
    expect(() => overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined)).toThrow(/大小限制/);
    expect(staged.prepare("SELECT output_url FROM jobs").get()).toEqual({ output_url: null });
  });

  it("rejects unsafe integers in extra fields instead of copying rounded values", async () => {
    job(); const saved = await backup(), staged = await candidate(saved.token);
    database.db.exec("UPDATE jobs SET progress = 9007199254740993");
    expect(() => overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined)).toThrow(/无损保全/);
    expect(staged.prepare("SELECT progress FROM jobs").get()).toEqual({ progress: null });
  });

  it("bounds private parent JSON before loading it, without returning its contents", async () => {
    job(); submission(); const saved = await backup(), staged = await candidate(saved.token);
    database.db.prepare("UPDATE ai_conversations SET data_json = ?").run(JSON.stringify({ private: "s".repeat(MANAGED_RECEIPT_LIMITS.recordBytes + 1) }));
    expect(() => overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined)).toThrow(/关联资料.*大小限制/);
    expect(staged.prepare("SELECT status FROM jobs").get()).toEqual({ status: "submitting" });
  });

  it("does not import newer parent drafts, names or grants while validating stable bindings", async () => {
    job(); submission(); const saved = await backup(), staged = await candidate(saved.token);
    database.db.exec("UPDATE projects SET name = 'New private name'; UPDATE ai_conversations SET data_json = json_set(data_json, '$.draft', 'New private draft')");
    const report = overlayManagedReceiptDatabases(staged, database.db, tokens(staged), () => undefined);
    expect(report.after.counts.changed).toBe(0);
    expect(staged.prepare("SELECT name FROM projects").get()).toEqual({ name: "Synthetic project" });
    expect(staged.prepare("SELECT json_extract(data_json, '$.draft') AS draft FROM ai_conversations").get()).toEqual({ draft: "" });
  });

  it("does not borrow caller transactions or accept the current connection as the target", async () => {
    job(); const saved = await backup(), staged = await candidate(saved.token), selected = tokens(staged);
    expect(() => overlayManagedReceiptDatabases(database.db, database.db, selected, () => undefined)).toThrow(/独立空闲/);
    staged.exec("BEGIN"); expect(() => overlayManagedReceiptDatabases(staged, database.db, selected, () => undefined)).toThrow(/独立空闲/);
    expect(staged.inTransaction).toBe(true); staged.exec("ROLLBACK");
  });

  it("detects current writes during the candidate transaction and rolls back candidate changes", async () => {
    job(); const saved = await backup(), staged = await candidate(saved.token), selected = tokens(staged); let changed = false;
    expect(() => overlayManagedReceiptDatabases(staged, database.db, selected, () => {
      if (staged.inTransaction && !changed) { changed = true; database.db.exec("UPDATE jobs SET status = 'needs-human'"); }
    })).toThrow(/现用数据库.*变化/);
    expect(changed).toBe(true); expect(staged.prepare("SELECT status FROM jobs").get()).toEqual({ status: "submitting" }); expect(staged.inTransaction).toBe(false);
  });

  it.each(["intent", "completion", "final-database", "archive", "cancel"])("refuses late %s changes and keeps the candidate held", async scenario => {
    job(); const saved = await backup(), selected = await select(saved.token); let changed = false;
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db, selected, { ...control, assertIdle() {
      const marker = path.join(destination, scenario === "completion" || scenario === "final-database" ? "managed-recovery-receipts.json" : "managed-recovery-receipts-intent.json");
      if (changed || !fs.existsSync(marker) || fs.statSync(marker).size === 0) return; changed = true;
      if (scenario === "intent" || scenario === "completion") fs.writeFileSync(marker, JSON.stringify({ tampered: true }));
      if (scenario === "final-database") { const writer = new Sqlite(path.join(destination, "xinying.sqlite3")); try { writer.exec("UPDATE jobs SET status = 'needs-human'"); } finally { writer.close(); } }
      if (scenario === "archive") fs.appendFileSync(path.join(archive, "payload/xinying.sqlite3"), "tampered");
      if (scenario === "cancel") abort.abort(Error("synthetic cancellation"));
    } })).rejects.toThrow();
    expect(changed).toBe(true); expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
    expect(database.db.prepare("SELECT status FROM jobs").get()).toEqual({ status: "submitting" });
  });

  it("does not allow overlapping or reused destinations", async () => {
    job(); const saved = await backup(), selected = await select(saved.token);
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, path.join(source, "nested"), saved.token, database.db, selected, control)).rejects.toThrow(/现用资料目录之外/);
    fs.mkdirSync(destination); fs.writeFileSync(path.join(destination, "keep.txt"), "untouched");
    await expect(stageManagedDataRecoveryWithCurrentReceipts(archive, destination, saved.token, database.db, selected, control)).rejects.toThrow(/不能合并或覆盖/);
    expect(fs.readFileSync(path.join(destination, "keep.txt"), "utf8")).toBe("untouched");
  });
});
