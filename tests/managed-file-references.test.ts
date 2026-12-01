import path from "node:path";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MANAGED_FILE_REFERENCE_LIMITS, previewManagedFileReferences } from "../src/main/managed-file-references";

describe("read-only known managed file reference reconciliation", () => {
  let db: Sqlite.Database;
  const sha256 = "a".repeat(64), destination = path.resolve("synthetic-held-candidate");
  const entries = [
    { path: "assets", directory: true as const }, { path: "assets/ref.png", directory: false as const, bytes: 12, sha256 },
    { path: "outputs", directory: true as const }, { path: "outputs/original.mov", directory: false as const, bytes: 30, sha256 },
    { path: "portraits", directory: true as const }, { path: "portraits/caf\u00e9.png", directory: false as const, bytes: 12, sha256 },
  ];
  const input = (extra = {}) => ({ backupId: "synthetic-backup", manifestToken: "b".repeat(64), sourceDataDir: "C:\\private\\Pro", destination, entries, ...extra });
  const preview = (extra = {}, check = () => {}) => previewManagedFileReferences(db, input(extra), check);
  function shared(file = "C:/private/Pro/assets/ref.png", digest = sha256, size = 12) {
    db.exec("CREATE TABLE shared_media_assets (file_path TEXT, sha256 TEXT, file_size INTEGER)");
    db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?)").run(file, digest, size);
  }
  function json(table: string, value: unknown, column = "data_json") {
    db.exec(`CREATE TABLE ${table} (${column} TEXT)`); db.prepare(`INSERT INTO ${table} VALUES (?)`).run(JSON.stringify(value));
  }
  beforeEach(() => { db = new Sqlite(":memory:"); });
  afterEach(() => { if (db.open) db.close(); vi.restoreAllMocks(); });

  it("maps exact verified originals without treating a proposed destination as verified or active", () => {
    shared(); const before = db.serialize(); const result = preview();
    expect(result.references).toEqual([expect.objectContaining({ source: "shared_media_assets", ordinal: "1", field: "file_path", status: "verified-file",
      relativePath: "assets/ref.png", proposedPath: path.join(destination, "assets/ref.png"), evidence: "database-content-and-manifest", disposition: "local-asset-rebind-review" })]);
    expect(result).toMatchObject({ candidateVerified: false, permitsActivation: false, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true });
    expect(result.counts["verified-file"]).toBe(1); expect(db.serialize()).toEqual(before);
    expect(JSON.stringify(result)).not.toContain("C:/private"); expect(JSON.stringify(result)).not.toContain("C:\\private");
  });
  it.each(["/Users/synthetic/Pro", "D:\\private\\Pro", "\\\\server\\share\\Pro"])("handles a selected %s root lexically on any host", sourceDataDir => {
    shared(`${sourceDataDir}/assets/ref.png`); expect(preview({ sourceDataDir }).references[0].status).toBe("verified-file");
  });
  it("accepts Windows root case/separator changes but never guesses relative filename case", () => {
    shared("c:\\PRIVATE\\pro\\assets\\REF.png");
    expect(preview().references[0]).toMatchObject({ status: "portable-path-conflict", relativePath: "assets/REF.png" });
    expect(preview().references[0].proposedPath).toBeUndefined();
  });
  it("does not normalize Unicode filenames into another original", () => {
    shared("C:/private/Pro/portraits/cafe\u0301.png"); expect(preview().references[0].status).toBe("portable-path-conflict");
  });
  it("also reports a case-conflicting original root without treating it as a safe mapping", () => {
    shared("C:/private/Pro/ASSETS/ref.png"); expect(preview().references[0].status).toBe("portable-path-conflict"); expect(preview().references[0].proposedPath).toBeUndefined();
  });
  it.each(["C:/private/Pro-other/assets/ref.png", "C:/other/assets/ref.png", "D:/private/Pro/assets/ref.png", "/private/Pro/assets/ref.png"])("keeps outside reference %s private and unresolved", file => {
    shared(file); const result = preview(); expect(result.references[0]).toMatchObject({ status: "external-reference" });
    expect(result.references[0].relativePath).toBeUndefined(); expect(result.references[0].proposedPath).toBeUndefined(); expect(JSON.stringify(result)).not.toContain(file);
  });
  it.each(["assets/ref.png", "C:assets/ref.png", "file:///C:/private/Pro/assets/ref.png", "C:/private/Pro/assets/../assets/ref.png", "C:/private/Pro/assets/ref.png:stream", "\\\\?\\C:\\private\\Pro\\assets\\ref.png", "C:/private/Pro/assets/ref.png\u0000"])("refuses unsafe or implicit path %s without echoing it", file => {
    shared(file); const result = preview(); expect(result.references[0].status).toBe("invalid-path"); expect(result.references[0].proposedPath).toBeUndefined();
  });
  it("distinguishes absent originals from deliberately excluded managed trees", () => {
    shared("C:/private/Pro/assets/missing.png");
    db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?)").run("C:/private/Pro/ai-director/workspace/private.png", sha256, 12);
    db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?)").run("C:/private/Pro/result-edit-imports/not-in-backup.png", sha256, 12);
    expect(preview().references.map(reference => reference.status)).toEqual(["missing-original", "excluded-managed-root", "excluded-managed-root"]);
  });
  it.each([["b".repeat(64), 12], [sha256, 13], ["not-a-digest", 12]])("does not suggest a rebind for database content mismatch", (digest, size) => {
    shared(undefined, String(digest), Number(size)); const reference = preview().references[0]; expect(reference.status).toBe("content-mismatch"); expect(reference.proposedPath).toBeUndefined();
  });
  it("reports directory/file mismatches and separately preserves grant reauthorization", () => {
    shared("C:/private/Pro/assets"); json("ai_conversations", { workspace: { root: "C:/private/Pro/assets", mode: "full-access", cloudAnalysis: true, platformUpload: true } });
    const result = preview(); expect(result.references.map(reference => [reference.status, reference.disposition])).toEqual([
      ["type-mismatch", "local-asset-rebind-review"], ["verified-directory", "reauthorize-workspace"],
    ]);
    expect(JSON.stringify(result)).not.toContain("full-access"); expect(JSON.stringify(result)).not.toContain("cloudAnalysis");
  });
  it("recognizes directory attachment kinds without granting access or calling them files", () => {
    json("ai_conversations", { draftAttachments: [{ kind: "directory", path: "C:/private/Pro/assets" }] });
    json("ai_messages", { attachments: [{ kind: "directory", path: "C:/private/Pro/assets" }] });
    expect(preview().references.map(reference => [reference.status, reference.disposition])).toEqual([
      ["verified-directory", "reselect-draft-and-source-version"], ["verified-directory", "preserve-history-use-separate-resolution"],
    ]);
  });
  it("separates drafts and proposed plans from paid historical paths without changing any JSON", () => {
    json("ai_conversations", { draft: "private-prompt", draftAttachments: [{ path: "C:/private/Pro/assets/ref.png", sourceVersion: "old-stamp" }] });
    json("ai_generation_plans", { manifest: { materials: [{ kind: "file", path: "C:/private/Pro/assets/ref.png" }, { kind: "platform-portrait", portraitId: "official" }] }, sources: [{ path: "C:/private/Pro/assets/ref.png", stamp: "old-stamp" }] });
    json("ai_generation_submissions", { manifest: { prompt: "private-prompt", materials: [{ kind: "file", path: "C:/private/Pro/assets/ref.png" }] }, sources: [] }, "plan_json");
    json("ai_audio_transcriptions", { receipt: { path: "C:/private/Pro/outputs/original.mov", status: "unknown" }, connectionKey: "private-key" });
    db.exec("CREATE TABLE jobs (output_path TEXT, references_json TEXT)");
    db.prepare("INSERT INTO jobs VALUES (?,?)").run("C:/private/Pro/outputs/original.mov", JSON.stringify([{ filePath: "C:/private/Pro/assets/ref.png", sha256, fileSize: 12 }]));
    const before = db.serialize(), result = preview();
    expect(result.references).toHaveLength(7); expect(result.references.every(reference => reference.status === "verified-file")).toBe(true);
    expect(result.references.filter(reference => reference.disposition === "preserve-history-use-separate-resolution")).toHaveLength(4);
    expect(result.references.filter(reference => reference.disposition === "revalidate-generation-plan")).toHaveLength(2);
    expect(db.serialize()).toEqual(before); for (const value of ["private-prompt", "old-stamp", "private-key"]) expect(JSON.stringify(result)).not.toContain(value);
  });
  it("covers explicit historical attachment, recycling, workbench and edit import fields", () => {
    json("ai_messages", { attachments: [{ path: "C:/private/Pro/assets/ref.png" }], text: "private-text" });
    json("ai_attachment_archives", { attachment: { path: "C:/private/Pro/assets/ref.png" } });
    json("ai_attachment_recycling", { path: "C:/private/Pro/assets" }, "snapshot_json");
    json("ai_generation_plan_backups", { references: [{ filePath: "C:/private/Pro/assets/ref.png", sha256, fileSize: 12 }] });
    json("result_reuse_imports", { filePath: "C:/private/Pro/assets/ref.png", sha256, fileSize: 12 });
    const result = preview(); expect(result.references).toHaveLength(5); expect(result.references.every(reference => reference.status.startsWith("verified-"))).toBe(true);
    expect(result.references.find(reference => reference.source === "result_reuse_imports")?.disposition).toBe("reselect-draft-and-source-version");
  });
  it("does not scan prompts, arbitrary nested keys, settings, or undocumented tables", () => {
    let accessed = false; db.function("trap", () => { accessed = true; throw Error("must-not-read-settings"); });
    db.exec("CREATE VIEW settings AS SELECT trap() AS value_json; CREATE VIEW private_engine AS SELECT trap() AS value_json");
    json("ai_messages", { text: "C:/private/Pro/assets/ref.png", other: { path: "C:/private/Pro/assets/ref.png" } });
    const result = preview(); expect(result.references).toEqual([]); expect(accessed).toBe(false); expect(result.exclusions.join(" ")).toContain("unrecognized");
  });
  it("pins reads to the verified main database instead of a same-name temporary table", () => {
    shared(); db.exec("CREATE TEMP TABLE shared_media_assets (file_path TEXT, sha256 TEXT, file_size INTEGER)");
    db.prepare("INSERT INTO temp.shared_media_assets VALUES (?,?,?)").run("C:/private-shadow/assets/not-selected.png", sha256, 12);
    const result = preview(); expect(result.references).toHaveLength(1); expect(result.references[0].status).toBe("verified-file");
    expect(JSON.stringify(result)).not.toContain("private-shadow");
  });
  it("binds destination, manifest, reference order and non-path source changes into a fresh token", () => {
    json("ai_messages", { attachments: [{ path: "C:/private/Pro/assets/ref.png" }, { path: "C:/private/Pro/outputs/original.mov" }], text: "first" });
    const first = preview().token; expect(preview().token).toBe(first);
    expect(preview({ destination: path.join(destination, "different") }).token).not.toBe(first);
    expect(preview({ manifestToken: "c".repeat(64) }).token).not.toBe(first);
    db.prepare("UPDATE ai_messages SET data_json = ?").run(JSON.stringify({ attachments: [{ path: "C:/private/Pro/outputs/original.mov" }, { path: "C:/private/Pro/assets/ref.png" }], text: "first" }));
    const reordered = preview().token; expect(reordered).not.toBe(first);
    db.prepare("UPDATE ai_messages SET data_json = json_set(data_json, '$.text', 'changed')").run(); expect(preview().token).not.toBe(reordered);
  });
  it("retains ordinals beyond JavaScript safe integers without collapsing record identities", () => {
    shared(); db.exec("UPDATE shared_media_assets SET rowid = 9007199254740992");
    db.prepare("INSERT INTO shared_media_assets (rowid,file_path,sha256,file_size) VALUES (?,?,?,?)").run(9007199254740993n, "C:/private/Pro/assets/ref.png", sha256, 12);
    expect(preview().references.map(reference => reference.ordinal)).toEqual(["9007199254740992", "9007199254740993"]);
  });
  it.each(["broken-json", "wrong-container", "view", "missing-column", "generated-column", "shadowed-rowid", "without-rowid"])("fails closed on %s instead of reporting full coverage", scenario => {
    if (scenario === "broken-json") { json("ai_messages", {}); db.exec("UPDATE ai_messages SET data_json = '{private-broken'"); }
    if (scenario === "wrong-container") json("ai_messages", { attachments: {} });
    if (scenario === "view") db.exec("CREATE VIEW ai_messages AS SELECT '{}' AS data_json");
    if (scenario === "missing-column") db.exec("CREATE TABLE shared_media_assets (file_path TEXT)");
    if (scenario === "generated-column") db.exec("CREATE TABLE ai_messages (text TEXT, data_json TEXT GENERATED ALWAYS AS ('{}') VIRTUAL)");
    if (scenario === "shadowed-rowid") {
      db.exec("CREATE TABLE ai_messages (rowid TEXT, data_json TEXT)");
      db.prepare("INSERT INTO ai_messages VALUES (?,?)").run("private-shadowed-rowid", JSON.stringify({ attachments: [{ path: "C:/private/Pro/assets/ref.png" }] }));
    }
    if (scenario === "without-rowid") db.exec("CREATE TABLE ai_messages (id TEXT PRIMARY KEY, data_json TEXT) WITHOUT ROWID");
    expect(() => preview()).toThrow(/结构|范围/);
  });
  it("refuses oversized private rows before fetching or parsing their contents", () => {
    db.exec("CREATE TABLE ai_messages (data_json TEXT)"); db.prepare("INSERT INTO ai_messages VALUES (?)").run("x".repeat(MANAGED_FILE_REFERENCE_LIMITS.recordBytes + 1));
    expect(() => preview()).toThrow(/上限/);
  });
  it("honors cancellation and rejects in-transaction mutation", () => {
    shared(); expect(() => preview({}, () => { throw Error("synthetic cancellation"); })).toThrow(/cancellation/);
    let changed = false;
    expect(() => preview({}, () => { if (db.inTransaction && !changed) { changed = true; db.exec("UPDATE shared_media_assets SET file_size = 13"); } })).toThrow(/数据库.*变化/);
    expect(changed).toBe(true); expect(db.inTransaction).toBe(false);
  });
  it("will not take over an existing transaction or treat a filesystem root as a selected profile", () => {
    expect(() => preview({ sourceDataDir: "C:/" })).toThrow(/结构|范围/);
    expect(() => preview({ sourceDataDir: "/" })).toThrow(/结构|范围/);
    expect(() => db.transaction(() => preview())()).toThrow(/结构|范围/);
  });
});
