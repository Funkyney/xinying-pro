import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANAGED_FILE_REFERENCE_LIMITS, previewManagedFileReferences, type ManagedFileReferencePreview } from "../src/main/managed-file-references";
import { rebindManagedDatabaseFileReferences, selectManagedFileRebindReferences } from "../src/main/managed-file-rebind";

describe("explicit current-file reference rebinding in an isolated database copy", () => {
  let source: Sqlite.Database, candidate: Sqlite.Database;
  const digest = "a".repeat(64), destination = path.resolve("synthetic-new-held-profile");
  const original = "C:/synthetic-old/Pro/assets/ref.png", output = "C:/synthetic-old/Pro/outputs/original.mov";
  const entries = [
    { path: "assets", directory: true as const }, { path: "assets/ref.png", directory: false as const, bytes: 12, sha256: digest },
    { path: "outputs", directory: true as const }, { path: "outputs/original.mov", directory: false as const, bytes: 30, sha256: digest },
  ];
  const preview = () => previewManagedFileReferences(source, { backupId: "synthetic-backup", manifestToken: "b".repeat(64), sourceDataDir: "C:/synthetic-old/Pro", destination, entries }, () => {});
  const selection = (value: ManagedFileReferencePreview, tables = ["shared_media_assets"]) => ({ previewToken: value.token,
    referenceTokens: value.references.filter(item => tables.includes(item.source)).map(item => item.selectionToken) });
  const write = (value: ManagedFileReferencePreview, selected = selection(value), check = () => {}) => rebindManagedDatabaseFileReferences(candidate, source, value, selected, check);
  const copy = () => { candidate.close(); candidate = new Sqlite(source.serialize()); candidate.pragma("foreign_keys = ON"); };
  beforeEach(() => {
    source = new Sqlite(":memory:"); candidate = new Sqlite(":memory:");
    source.exec(`CREATE TABLE shared_media_assets (file_path TEXT, sha256 TEXT, file_size INTEGER, title TEXT); CREATE TABLE reference_assets (file_path TEXT, sha256 TEXT, file_size INTEGER);
      CREATE TABLE portrait_assets (file_path TEXT); CREATE TABLE platform_results (output_path TEXT);
      CREATE TABLE jobs (output_path TEXT, references_json TEXT); CREATE TABLE ai_conversations (data_json TEXT);
      CREATE TABLE ai_generation_submissions (plan_json TEXT); CREATE TABLE settings (name TEXT, ciphertext BLOB);
      CREATE TABLE unknown_future_data (value BLOB, integer_value INTEGER, real_value REAL, nullable TEXT)`);
    source.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?)").run(original, digest, 12, "private-title");
    source.prepare("INSERT INTO reference_assets VALUES (?,?,?)").run(original, digest, 12);
    source.prepare("INSERT INTO portrait_assets VALUES (?)").run(original);
    source.prepare("INSERT INTO platform_results VALUES (?)").run(output);
    source.prepare("INSERT INTO jobs VALUES (?,?)").run(output, JSON.stringify([{ filePath: original, sha256: digest, fileSize: 12 }]));
    source.prepare("INSERT INTO ai_conversations VALUES (?)").run(JSON.stringify({ workspace: { root: "C:/synthetic-old/Pro/assets", mode: "full-access" }, draft: "private-draft", draftAttachments: [{ path: original }] }));
    source.prepare("INSERT INTO ai_generation_submissions VALUES (?)").run(JSON.stringify({ manifest: { prompt: "private-prompt", materials: [{ path: original }] } }));
    source.prepare("INSERT INTO settings VALUES (?,?)").run("synthetic-encrypted-value", Buffer.from([0, 255, 1]));
    source.prepare("INSERT INTO unknown_future_data VALUES (?,?,?,?)").run(Buffer.from([0, 255, 0]), 9007199254740993n, 1.25, null);
    copy();
  });
  afterEach(() => { if (source.open) source.close(); if (candidate.open) candidate.close(); });

  it("writes only the selected four scalar fields and preserves every other stored value", () => {
    const current = preview(), sourceBefore = source.serialize();
    const preserved = ["jobs", "ai_conversations", "ai_generation_submissions", "settings", "unknown_future_data"];
    const rows = preserved.map(table => source.prepare(`SELECT * FROM ${table}`).safeIntegers(true).all());
    const result = write(current, selection(current, ["shared_media_assets", "reference_assets", "portrait_assets", "platform_results"]));
    expect(result).toMatchObject({ selected: 4, unchangedReferences: current.references.length - 4, otherDatabaseValuesPreserved: true, permitsActivation: false,
      requiresPermissionRevalidation: true, requiresReceiptReview: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true });
    expect(result.beforeRowsSha256).not.toBe(result.afterRowsSha256);
    for (const table of ["shared_media_assets", "reference_assets", "portrait_assets"]) expect(candidate.prepare(`SELECT file_path FROM ${table}`).get()).toEqual({ file_path: path.join(destination, "assets/ref.png") });
    expect(candidate.prepare("SELECT output_path FROM platform_results").get()).toEqual({ output_path: path.join(destination, "outputs/original.mov") });
    for (const [index, table] of preserved.entries()) expect(candidate.prepare(`SELECT * FROM ${table}`).safeIntegers(true).all()).toEqual(rows[index]);
    expect(candidate.prepare("SELECT title FROM shared_media_assets").get()).toEqual({ title: "private-title" });
    expect(source.serialize()).toEqual(sourceBefore);
    for (const value of ["private-title", "private-draft", "private-prompt", original, "full-access"]) expect(JSON.stringify(result)).not.toContain(value);
  });
  it("leaves unselected current assets on their original path", () => {
    const value = preview(); write(value);
    expect(candidate.prepare("SELECT file_path FROM shared_media_assets").get()).not.toEqual({ file_path: original });
    expect(candidate.prepare("SELECT file_path FROM reference_assets").get()).toEqual({ file_path: original });
    expect(candidate.prepare("SELECT output_path FROM platform_results").get()).toEqual({ output_path: output });
  });
  it.each(["stale", "empty", "duplicate", "unknown", "historical", "grant", "draft", "wrong-token-type"])("rejects %s selections without changing the copy", kind => {
    const value = preview(), selected = selection(value), before = candidate.serialize();
    if (kind === "stale") selected.previewToken = "0".repeat(64);
    if (kind === "empty") selected.referenceTokens = [];
    if (kind === "duplicate") selected.referenceTokens.push(selected.referenceTokens[0]);
    if (kind === "unknown") selected.referenceTokens = ["0".repeat(64)];
    if (kind === "historical") selected.referenceTokens = [value.references.find(item => item.source === "jobs")!.selectionToken];
    if (kind === "grant") selected.referenceTokens = [value.references.find(item => item.disposition === "reauthorize-workspace")!.selectionToken];
    if (kind === "draft") selected.referenceTokens = [value.references.find(item => item.disposition === "reselect-draft-and-source-version")!.selectionToken];
    if (kind === "wrong-token-type") selected.referenceTokens = [null as unknown as string];
    expect(() => write(value, selected)).toThrow(/结构|选择/); expect(candidate.serialize()).toEqual(before);
  });
  it.each(["missing", "external", "case", "contents", "directory"])("refuses an unresolved %s asset", kind => {
    const file = kind === "missing" ? original.replace("ref.png", "missing.png") : kind === "external" ? "D:/outside/ref.png"
      : kind === "case" ? original.replace("ref.png", "REF.png") : kind === "directory" ? "C:/synthetic-old/Pro/assets" : original;
    source.prepare("UPDATE shared_media_assets SET file_path = ?, sha256 = ?").run(file, kind === "contents" ? "c".repeat(64) : digest); copy();
    const value = preview(), before = candidate.serialize();
    expect(() => write(value)).toThrow(/结构|选择/); expect(candidate.serialize()).toEqual(before);
  });
  it("binds individual selections to destination, row, and source fingerprint", () => {
    const first = preview(); expect(first.references[0].selectionToken).toMatch(/^[a-f0-9]{64}$/);
    source.prepare("UPDATE shared_media_assets SET file_size = 13").run();
    const second = preview(); expect(second.references[0].selectionToken).not.toBe(first.references[0].selectionToken);
    expect(() => selectManagedFileRebindReferences(second, { previewToken: second.token, referenceTokens: [first.references[0].selectionToken] })).toThrow();
  });
  it.each(["unknown-cell", "schema", "old-path"])("rejects candidate %s divergence before writing", kind => {
    const value = preview();
    if (kind === "unknown-cell") candidate.exec("UPDATE unknown_future_data SET nullable = 'changed'");
    if (kind === "schema") candidate.exec("CREATE INDEX altered_schema ON shared_media_assets(title)");
    if (kind === "old-path") candidate.exec("UPDATE shared_media_assets SET file_path = 'D:/changed/ref.png'");
    const before = candidate.serialize(); expect(() => write(value)).toThrow(/结构|不一致/); expect(candidate.serialize()).toEqual(before);
  });
  it.each(["trigger", "generated", "shadowed-rowid", "without-rowid", "virtual", "foreign-path"])("refuses %s layouts that could hide writes or row identities", kind => {
    if (kind === "trigger") source.exec("CREATE TRIGGER change_unknown AFTER UPDATE ON shared_media_assets BEGIN UPDATE unknown_future_data SET nullable = 'side-effect'; END");
    if (kind === "generated") source.exec("CREATE TABLE generated_data (raw TEXT, hidden TEXT GENERATED ALWAYS AS (raw) STORED)");
    if (kind === "shadowed-rowid") source.exec("CREATE TABLE shadowed_data (rowid INTEGER, value TEXT)");
    if (kind === "without-rowid") source.exec("CREATE TABLE special_data (id TEXT PRIMARY KEY) WITHOUT ROWID");
    if (kind === "virtual") source.exec("CREATE VIRTUAL TABLE virtual_data USING fts5(value)");
    if (kind === "foreign-path") source.exec("CREATE UNIQUE INDEX unique_path ON shared_media_assets(file_path); CREATE TABLE linked_data (path TEXT REFERENCES shared_media_assets(file_path) ON UPDATE CASCADE)");
    copy(); const value = preview(), before = candidate.serialize();
    expect(() => write(value)).toThrow(/结构|选择/); expect(candidate.serialize()).toEqual(before);
  });
  it.each(["attached", "temporary"])("rejects an %s database namespace", kind => {
    const value = preview(); candidate.exec(kind === "attached" ? "ATTACH DATABASE ':memory:' AS extra" : "CREATE TEMP TABLE shared_media_assets (file_path TEXT)");
    expect(() => write(value)).toThrow(/结构|选择/);
  });
  it("keeps adjacent bigint row identities distinct", () => {
    source.exec("UPDATE shared_media_assets SET rowid = 9007199254740992");
    source.prepare("INSERT INTO shared_media_assets (rowid,file_path,sha256,file_size,title) VALUES (?,?,?,?,?)").run(9007199254740993n, original, digest, 12, "second-row");
    copy(); const value = preview(), selected = { previewToken: value.token, referenceTokens: [value.references.find(item => item.source === "shared_media_assets" && item.ordinal === "9007199254740993")!.selectionToken] };
    const result = write(value, selected); expect(result.changes[0].ordinal).toBe("9007199254740993");
    expect(candidate.prepare("SELECT file_path FROM shared_media_assets ORDER BY rowid").all()).toEqual([{ file_path: original }, { file_path: path.join(destination, "assets/ref.png") }]);
  });
  it.each(["cancel", "extra-write", "source-write"])("rolls back all selected updates on %s during the transaction", kind => {
    const value = preview(), before = candidate.serialize(); let injected = false;
    const check = () => {
      if (injected || !candidate.inTransaction || (candidate.prepare("SELECT file_path FROM shared_media_assets").get() as { file_path: string }).file_path === original) return;
      injected = true;
      if (kind === "cancel") throw Error("synthetic mid-transaction cancellation");
      if (kind === "extra-write") candidate.exec("UPDATE unknown_future_data SET nullable = 'unapproved'");
      if (kind === "source-write") source.exec("UPDATE unknown_future_data SET nullable = 'source-changed'");
    };
    expect(() => write(value, selection(value, ["shared_media_assets", "platform_results"]), check)).toThrow(/cancellation|额外变化|来源数据库/);
    expect(injected).toBe(true); expect(candidate.inTransaction).toBe(false); expect(candidate.serialize()).toEqual(before);
  });
  it("refuses an oversized unknown row instead of skipping private data preservation", () => {
    source.prepare("INSERT INTO unknown_future_data (value) VALUES (?)").run(Buffer.alloc(MANAGED_FILE_REFERENCE_LIMITS.recordBytes + 1)); copy();
    const value = preview(), fingerprint = () => createHash("sha256").update(candidate.serialize()).digest("hex"), before = fingerprint();
    expect(() => write(value)).toThrow(/上限/); expect(fingerprint()).toBe(before);
  });
  it("does not take over another transaction or ignore foreign-key enforcement", () => {
    const value = preview(); expect(() => candidate.transaction(() => write(value))()).toThrow(/结构/);
    candidate.pragma("foreign_keys = OFF"); expect(() => write(value)).toThrow(/结构/);
  });
});
