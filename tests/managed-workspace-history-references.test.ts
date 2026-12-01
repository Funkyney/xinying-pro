import path from "node:path";
import { randomUUID } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { previewManagedFileReferences } from "../src/main/managed-file-references";
import { selectManagedFileRebindReferences } from "../src/main/managed-file-rebind";

describe("managed workspace history reference inventory", () => {
  let db: Sqlite.Database;
  const conversation = randomUUID(), textId = randomUUID(), requestId = randomUUID();
  const sha256 = "a".repeat(64), destination = path.resolve("synthetic-workspace-history-held");
  const textCopy = `ai-file-history/${textId}.txt`, scriptCopy = `ai-script-runs/${requestId}/source.js`;
  const input = () => ({ backupId: "synthetic", manifestToken: "b".repeat(64), sourceDataDir: "C:/private/Pro", destination, entries: [
    { path: "assets", directory: true as const },
    { path: "assets/source.txt", directory: false as const, sha256, bytes: 12 },
    { path: textCopy, directory: false as const, sha256, bytes: 12 },
    { path: scriptCopy, directory: false as const, sha256, bytes: 999 },
  ] });
  const preview = () => previewManagedFileReferences(db, input(), () => {});
  const copies = () => preview().references.filter(item => item.location === "derived-copy");
  const scriptRecord = () => ({ requestId, path: "D:/external/private-runner.JS", cwd: "C:/private/Pro/assets", sha256, runtime: "node",
    interpreter: "D:/private-interpreter/node.exe", args: ["private-argument"], sourcePreview: "private-source-code", stdout: "private-output",
    status: "completed", startedAt: "2026-11-29T00:00:00.000Z", exitCode: 0 });
  function text() {
    db.prepare("INSERT INTO ai_text_backups VALUES (?,?,?,?,?,?)").run(textId, conversation, "D:/external/private-original.txt", sha256, 12, "2026-11-29");
  }
  function script(record = scriptRecord()) {
    db.prepare("INSERT INTO ai_script_runs VALUES (?,?,?,?)").run(requestId, conversation, "c".repeat(64), JSON.stringify(record));
  }
  beforeEach(() => {
    db = new Sqlite(":memory:");
    db.exec(`CREATE TABLE ai_text_backups (id TEXT, conversation_id TEXT, path TEXT, content_sha256 TEXT, size INTEGER, created_at TEXT);
      CREATE TABLE ai_script_runs (request_id TEXT, conversation_id TEXT, signature TEXT, record TEXT);
      CREATE TABLE ai_file_operations (request_id TEXT, conversation_id TEXT, signature TEXT, record TEXT);
      CREATE TABLE ai_file_access (id TEXT, conversation_id TEXT, path TEXT, operation TEXT, timestamp TEXT, allowed INTEGER);`);
  });
  afterEach(() => db.close());

  it("finds text and script copies independently of unavailable external sources without modifying history", () => {
    text(); script(); const before = db.serialize(), report = preview(), derived = copies();
    expect(derived).toHaveLength(2);
    expect(derived.map(item => item.relativePath).sort()).toEqual([textCopy, scriptCopy].sort());
    expect(derived.every(item => item.status === "verified-file" && item.evidence === "database-content-and-manifest"
      && item.disposition === "preserve-history-use-separate-resolution")).toBe(true);
    expect(report.references.filter(item => item.status === "external-reference")).toHaveLength(2);
    expect(report.references.find(item => item.field === "record/cwd")).toMatchObject({ status: "verified-directory" });
    for (const privateValue of ["D:/external", "private-original", "private-runner", "private-interpreter", "private-argument", "private-source-code", "private-output"]) {
      expect(JSON.stringify(report)).not.toContain(privateValue);
    }
    expect(report).toMatchObject({ permitsActivation: false, candidateVerified: false, requiresPermissionRevalidation: true, requiresEngineReconciliation: true });
    expect(db.serialize()).toEqual(before);
    for (const item of report.references) expect(() => selectManagedFileRebindReferences(report, { previewToken: report.token, referenceTokens: [item.selectionToken] })).toThrow();
  });
  it("inventories historical source/destination paths, directory operations and denied access without approving them", () => {
    for (const record of [
      { action: "copy", path: "C:/private/Pro/assets/source.txt", destination: "D:/external/private-target.txt", status: "unknown" },
      { action: "mkdir", path: "C:/private/Pro/assets", status: "completed" },
      { action: "move", path: "C:/private/Pro/assets", destination: "C:/private/Pro/assets/source.txt", directory: true, status: "partial" },
    ]) db.prepare("INSERT INTO ai_file_operations VALUES (?,?,?,?)").run(randomUUID(), conversation, "signature", JSON.stringify(record));
    db.prepare("INSERT INTO ai_file_access VALUES (?,?,?,?,?,?)").run(randomUUID(), conversation, "C:/private/Pro/assets", "private-access-operation", "date", 0);
    const before = db.serialize(), report = preview();
    expect(report.references.map(item => item.status)).toEqual(["verified-directory", "verified-file", "external-reference", "verified-directory", "verified-directory", "type-mismatch"]);
    expect(report.references.every(item => item.disposition === "preserve-history-use-separate-resolution")).toBe(true);
    expect(JSON.stringify(report)).not.toContain("private-access-operation");
    expect(db.serialize()).toEqual(before);
  });
  it.each(["hash", "size", "missing", "type", "case"])("diagnoses a %s-mismatched text copy rather than dropping the record", scenario => {
    text(); const data = input(), entry = data.entries.find(item => item.path === textCopy)!;
    if (scenario === "hash") entry.sha256 = "d".repeat(64);
    if (scenario === "size") entry.bytes = 13;
    if (scenario === "missing") data.entries = data.entries.filter(item => item.path !== textCopy);
    if (scenario === "type") (entry as any).directory = true;
    if (scenario === "case") entry.path = textCopy.replace(".txt", ".TXT");
    const item = previewManagedFileReferences(db, data, () => {}).references.find(value => value.location === "derived-copy")!;
    expect(item.status).toBe(({ hash: "content-mismatch", size: "content-mismatch", missing: "missing-original", type: "type-mismatch", case: "portable-path-conflict" })[scenario]);
    expect(item.proposedPath).toBeUndefined();
  });
  it.each(["id", "owner", "hash", "size", "duplicate"])("refuses %s-corrupt text history identities", scenario => {
    text();
    if (scenario === "id") db.exec("UPDATE ai_text_backups SET id='../unsafe'");
    if (scenario === "owner") db.exec("UPDATE ai_text_backups SET conversation_id='not-an-id'");
    if (scenario === "hash") db.exec("UPDATE ai_text_backups SET content_sha256='invalid'");
    if (scenario === "size") db.exec("UPDATE ai_text_backups SET size=-1");
    if (scenario === "duplicate") db.exec("INSERT INTO ai_text_backups SELECT * FROM ai_text_backups");
    expect(copies().length).toBeGreaterThan(0);
    expect(copies().every(item => item.status === "identity-mismatch" && !item.proposedPath && !item.relativePath)).toBe(true);
  });
  it.each(["request", "owner", "hash", "runtime", "extension", "started", "status", "duplicate"])("refuses %s-corrupt script copy identities", scenario => {
    const record = scriptRecord();
    if (scenario === "request") record.requestId = randomUUID();
    if (scenario === "hash") record.sha256 = "invalid";
    if (scenario === "runtime") record.runtime = "python";
    if (scenario === "extension") record.path = "D:/external/unsafe.ps1";
    if (scenario === "started") record.startedAt = "not-a-time";
    if (scenario === "status") record.status = "awaiting-confirmation";
    script(record);
    if (scenario === "owner") db.exec("UPDATE ai_script_runs SET conversation_id='invalid'");
    if (scenario === "duplicate") db.exec("INSERT INTO ai_script_runs SELECT * FROM ai_script_runs");
    expect(copies().length).toBeGreaterThan(0);
    expect(copies().every(item => item.status === "identity-mismatch" && !item.proposedPath && !item.relativePath)).toBe(true);
  });
  it.each(["preparing-runtime", "awaiting-confirmation", "cancelled", "failed"])("does not invent an archive for %s before the stored start marker", status => {
    script({ ...scriptRecord(), status, startedAt: null as any });
    expect(copies()).toEqual([]);
    expect(preview().coverage.find(item => item.source === "ai_script_runs")).toMatchObject({ state: "present", records: 1 });
  });
  it.each([".py", ".mjs", ".cjs"])("uses the fixed %s script archive recipe and recorded hash, never truncated source preview size", extension => {
    script({ ...scriptRecord(), path: `D:/external/private-script${extension}`, runtime: extension === ".py" ? "python" : "node" });
    const data = input(); data.entries.find(item => item.path === scriptCopy)!.path = scriptCopy.replace(/\.js$/, extension);
    const item = previewManagedFileReferences(db, data, () => {}).references.find(value => value.location === "derived-copy")!;
    expect(item).toMatchObject({ status: "verified-file", relativePath: scriptCopy.replace(/\.js$/, extension) });
  });
  it("rejects a script hash mismatch and does not infer missing legacy start markers", () => {
    script(); const data = input(); data.entries.find(item => item.path === scriptCopy)!.sha256 = "e".repeat(64);
    expect(previewManagedFileReferences(db, data, () => {}).references.find(item => item.location === "derived-copy")?.status).toBe("content-mismatch");
    db.exec("UPDATE ai_script_runs SET record=json_remove(record,'$.startedAt')"); expect(copies()).toEqual([]);
  });
  it("binds copy hashes, ownership and script receipts into the preview token", () => {
    text(); script(); const first = preview().token; expect(preview().token).toBe(first);
    db.prepare("UPDATE ai_text_backups SET conversation_id=?").run(randomUUID()); expect(preview().token).not.toBe(first);
    const second = preview().token;
    db.exec("UPDATE ai_script_runs SET record=json_set(record,'$.stdout','different-private-output')"); expect(preview().token).not.toBe(second);
  });
  it("rejects malformed records and missing required scalar columns", () => {
    script(); db.exec("UPDATE ai_script_runs SET record='{broken'"); expect(() => preview()).toThrow(/结构|范围/);
    db.exec("DELETE FROM ai_script_runs; DROP TABLE ai_text_backups; CREATE TABLE ai_text_backups(path TEXT)"); expect(() => preview()).toThrow(/结构|范围/);
  });
  it("honors cancellation and does not use temporary shadow history tables", () => {
    text(); db.exec("CREATE TEMP TABLE ai_text_backups(id TEXT)"); expect(copies()[0].status).toBe("verified-file");
    expect(() => previewManagedFileReferences(db, input(), () => { throw Error("cancelled"); })).toThrow(/cancelled/);
    let changed = false;
    expect(() => previewManagedFileReferences(db, input(), () => {
      if (db.inTransaction && !changed) { changed = true; db.exec("UPDATE main.ai_text_backups SET size=13"); }
    })).toThrow(/数据库.*变化/);
    expect(changed).toBe(true); expect(db.inTransaction).toBe(false);
  });
});
