import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Sqlite from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { SeedanceEvaluationJournal } from "../src/main/ai/seedance-evaluation-journal";
import { compareManagedReceiptDatabases } from "../src/main/managed-receipt-comparison";
import { overlayManagedReceiptDatabases } from "../src/main/managed-receipt-merge";
import { compareManagedBackupReceipts, createManagedDataBackup, stageManagedDataRecoveryWithCurrentReceipts } from "../src/main/managed-data-backup";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";
import { seedanceEvaluationReport } from "./fixtures/seedance-evaluation";

const connections: Array<{ close(): void }> = [];
afterEach(() => { for (const value of connections.splice(0)) value.close(); });
const check = () => {};
function setup() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-evaluation-receipts-"));
  const create = (name: string) => {
    const directory = path.join(root, name); fs.mkdirSync(directory);
    const database = new XinyingDatabase(path.join(directory, "xinying.sqlite3")); connections.push(database);
    return { directory, database, journal: new SeedanceEvaluationJournal(database) };
  };
  return { root, backup: create("backup"), current: create("current") };
}
describe("evaluation paid intents are included in managed backup receipt review", () => {
  it("detects current-only, changed and unresolved evaluation receipts without exposing prompts or connection details", () => {
    const fixture = setup(), original = seedanceEvaluationReport(), changed = structuredClone(original);
    fixture.backup.journal.create(original); changed.revision++; changed.status = "running"; changed.requests = 1; changed.results[0].status = "responding";
    changed.results[0].response = "PRIVATE_CANDIDATE"; changed.baseUrl = "https://private-provider.invalid/v1";
    fixture.current.journal.create(changed); fixture.current.journal.create(seedanceEvaluationReport({ status: "cancelled" }));
    const comparison = compareManagedReceiptDatabases(fixture.backup.database.db, fixture.current.database.db, check);
    expect(comparison).toMatchObject({ permitsActivation: false, requiresReceiptReview: true, counts: { changed: 1, currentOnly: 1, unresolvedCurrent: 1 } });
    expect(comparison.coverage).toContainEqual({ source: "ai_seedance_evaluations", backup: "present", current: "present" });
    expect(comparison.differences.find(item => item.recordId === original.id)).toMatchObject({ source: "ai_seedance_evaluations", current: { dispatchEvidence: true, unresolved: true } });
    for (const secret of ["PRIVATE_CANDIDATE", "private-provider.invalid", original.token]) expect(JSON.stringify(comparison)).not.toContain(secret);
  });
  it("explicitly preserves newer evaluation rows while keeping backup-only IDs and requiring review", () => {
    const fixture = setup(), original = seedanceEvaluationReport(), backupOnly = seedanceEvaluationReport({ status: "failed" });
    fixture.backup.journal.create(original); fixture.backup.journal.create(backupOnly);
    const current = { ...original, revision: 2, status: "interrupted" as const, requests: 1, recoveredAt: new Date().toISOString() };
    fixture.current.journal.create(current); const extra = seedanceEvaluationReport({ status: "cancelled" }); fixture.current.journal.create(extra);
    const before = compareManagedReceiptDatabases(fixture.backup.database.db, fixture.current.database.db, check);
    const result = overlayManagedReceiptDatabases(fixture.backup.database.db, fixture.current.database.db, before, check);
    expect(result.copied).toContainEqual({ source: "ai_seedance_evaluations", records: 2 }); expect(result.permitsActivation).toBe(false);
    expect(result.after).toMatchObject({ requiresReceiptReview: true, counts: { currentOnly: 0, changed: 0, backupOnly: 1 } });
    expect(fixture.backup.journal.get(original.id)?.report).toEqual(current); expect(fixture.backup.journal.get(backupOnly.id)?.report).toEqual(backupOnly);
    expect(fixture.backup.journal.get(extra.id)?.report).toEqual(extra);
  });
  it("retains evaluations in the real snapshot database and held receipt-preservation copy", async () => {
    const fixture = setup(), report = seedanceEvaluationReport({ status: "cancelled" }); fixture.current.journal.create(report);
    const control = { signal: new AbortController().signal, assertIdle: check }, archive = path.join(fixture.root, "archive"), destination = path.join(fixture.root, "held");
    const snapshot = await createManagedDataBackup(fixture.current.directory, archive, control);
    const after = seedanceEvaluationReport({ status: "running", requests: 1 }); fixture.current.journal.create(after);
    const comparison = await compareManagedBackupReceipts(archive, snapshot.token, fixture.current.database.db, control);
    expect(comparison.differences).toContainEqual(expect.objectContaining({ source: "ai_seedance_evaluations", recordId: after.id, kind: "current-only" }));
    const result = await stageManagedDataRecoveryWithCurrentReceipts(archive, destination, snapshot.token, fixture.current.database.db, comparison, control);
    expect(result.permitsActivation).toBe(false); expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
    const reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true }); connections.push(reader);
    const rows = reader.prepare("SELECT data_json FROM ai_seedance_evaluations ORDER BY rowid").all() as Array<{ data_json: string }>;
    expect(rows.map(row => JSON.parse(row.data_json))).toEqual([report, after]);
  });
  it("refuses old archive coverage mismatch instead of claiming the new receipt table was preserved", () => {
    const fixture = setup(); fixture.backup.database.db.exec("DROP TABLE ai_seedance_evaluations");
    const report = seedanceEvaluationReport(); fixture.current.journal.create(report);
    const comparison = compareManagedReceiptDatabases(fixture.backup.database.db, fixture.current.database.db, check);
    expect(comparison.coverage).toContainEqual({ source: "ai_seedance_evaluations", backup: "absent", current: "present" });
    expect(() => overlayManagedReceiptDatabases(fixture.backup.database.db, fixture.current.database.db, comparison, check)).toThrow("覆盖不一致");
    expect(fixture.current.journal.get(report.id)?.report).toEqual(report);
  });
});
