import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Sqlite, { type Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { DATABASE_CHECKPOINT_DIRECTORY, DatabaseMigrationGuard, inspectDatabaseMigrationCheckpoint } from "../src/core/database-migration";
import { AiStore } from "../src/main/ai/store";
import { AiCreativeContextService } from "../src/main/ai/creative-context";

describe("transactional local database migration checkpoints, not whole-app backups", () => {
  let root: string, file: string;
  const handles = new Set<Database>();
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-db-migration-"));
    file = path.join(root, "fixture.sqlite3");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const handle of handles) if (handle.open) handle.close();
    handles.clear();
    // Only this test's resolved mkdtemp tree; never an installed profile.
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^xinying-db-migration-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const open = (location = file, options?: Sqlite.Options) => { const handle = new Sqlite(location, options); handles.add(handle); return handle; };
  const app = () => { const database = new XinyingDatabase(file); handles.add(database.db); return database; };
  const codec = { available: () => false, encrypt: (value: string) => value, decrypt: (value: string) => value };
  const checkpoints = () => fs.existsSync(path.join(root, DATABASE_CHECKPOINT_DIRECTORY)) ? fs.readdirSync(path.join(root, DATABASE_CHECKPOINT_DIRECTORY)).filter(name => name.startsWith("checkpoint-")) : [];
  function fixture() {
    const database = open(); database.pragma("journal_mode = WAL"); database.pragma("wal_autocheckpoint = 0");
    database.exec("CREATE TABLE receipts (id TEXT PRIMARY KEY, status TEXT NOT NULL, data_json TEXT NOT NULL)");
    database.pragma("wal_checkpoint(TRUNCATE)");
    database.prepare("INSERT INTO receipts VALUES (?, ?, ?)").run("paid-request", "unknown", JSON.stringify({ taskId: "platform-task", resubmit: false }));
    return { database, guard: new DatabaseMigrationGuard(database) };
  }

  it("does not back up a fresh database or write a new checkpoint on an unchanged reopen", () => {
    let database = app(); expect(database.migrationCheckpoint).toBeNull(); expect(checkpoints()).toEqual([]);
    database.close(); database = app(); expect(database.migrationCheckpoint).toBeNull(); expect(checkpoints()).toEqual([]);
  });

  it("includes committed WAL-only paid receipts, while excluding uncommitted migration edits", () => {
    const { database, guard } = fixture();
    const mainOnly = path.join(root, "incorrect-main-only.sqlite3"); fs.copyFileSync(file, mainOnly);
    expect(open(mainOnly, { readonly: true }).prepare("SELECT * FROM receipts").all()).toEqual([]);
    expect(fs.statSync(`${file}-wal`).size).toBeGreaterThan(32);
    const before = database.pragma("schema_version", { simple: true });
    const value = guard.run("fixture-upgrade", () => {
      database.exec("ALTER TABLE receipts ADD COLUMN note TEXT; UPDATE receipts SET status = 'do-not-replay'");
      return "migration-result";
    });
    expect(value).toBe("migration-result");
    const saved = guard.checkpoint!; expect(saved.schemaVersion).toBe(before);
    expect(saved).toMatchObject({ coverage: "sqlite-only", restorePolicy: "manual-only-no-replay", sourceName: "fixture.sqlite3", scope: "fixture-upgrade" });
    expect(inspectDatabaseMigrationCheckpoint(saved.directory)).toEqual(saved);
    const snapshot = open(path.join(saved.directory, "database.sqlite3"), { readonly: true });
    expect(snapshot.prepare("SELECT * FROM receipts").all()).toEqual([{ id: "paid-request", status: "unknown", data_json: '{"taskId":"platform-task","resubmit":false}' }]);
    expect((snapshot.pragma("table_info(receipts)") as Array<{ name: string }>).map(column => column.name)).not.toContain("note");
    expect(database.prepare("SELECT status FROM receipts").get()).toEqual({ status: "do-not-replay" });
    expect(fs.readdirSync(saved.directory).sort()).toEqual(["database.sqlite3", "manifest.json"]);
  });

  it("protects data-only repairs and retains one verified baseline across multiple schema groups", () => {
    const { database, guard } = fixture();
    guard.run("data-repair", () => database.prepare("UPDATE receipts SET status = 'needs-human'").run());
    const saved = guard.checkpoint!;
    guard.run("next-schema", () => database.exec("CREATE TABLE next_feature (id TEXT)"));
    expect(guard.checkpoint).toEqual(saved); expect(checkpoints()).toHaveLength(1);
    const snapshot = open(path.join(saved.directory, "database.sqlite3"), { readonly: true });
    expect(snapshot.prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
    expect(snapshot.prepare("SELECT name FROM sqlite_schema WHERE name = 'next_feature'").get()).toBeUndefined();
  });

  it("does not create copies for no-op SQL", () => {
    const { database, guard } = fixture();
    guard.run("no-change", () => { database.exec("CREATE TABLE IF NOT EXISTS receipts (id TEXT)"); database.prepare("UPDATE receipts SET status = ? WHERE id = ?").run("unused", "missing"); });
    expect(guard.checkpoint).toBeNull(); expect(checkpoints()).toEqual([]);
  });

  it("holds the writer boundary until the pre-change snapshot is complete", () => {
    const { database, guard } = fixture(), otherWriter = open(file, { timeout: 1 });
    guard.run("single-writer", () => {
      expect(() => otherWriter.prepare("UPDATE receipts SET status = 'concurrent-change'").run()).toThrow(/locked/);
      database.exec("CREATE TABLE next_feature (id TEXT)");
    });
    const snapshot = open(path.join(guard.checkpoint!.directory, "database.sqlite3"), { readonly: true });
    expect(snapshot.prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
    expect(otherWriter.prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
  });

  it("preserves sparse explicit row identities and original data ordering", () => {
    const { database, guard } = fixture();
    database.exec("CREATE TABLE ordered_notes (id TEXT PRIMARY KEY, text TEXT); INSERT INTO ordered_notes(rowid,id,text) VALUES (9,'first','first'),(301,'second','second')");
    guard.run("ordered-data", () => database.exec("ALTER TABLE receipts ADD COLUMN note TEXT"));
    const snapshot = open(path.join(guard.checkpoint!.directory, "database.sqlite3"), { readonly: true });
    expect(snapshot.prepare("SELECT rowid,id,text FROM ordered_notes ORDER BY rowid").all()).toEqual(database.prepare("SELECT rowid,id,text FROM ordered_notes ORDER BY rowid").all());
  });

  it("rolls back all DDL and DML when a migration throws, without replaying receipts", () => {
    const { database, guard } = fixture();
    expect(() => guard.run("failed-upgrade", () => {
      database.exec("ALTER TABLE receipts ADD COLUMN broken TEXT; UPDATE receipts SET status = 'sent-again'");
      throw Error("synthetic migration failure");
    })).toThrow("synthetic migration failure");
    expect(database.inTransaction).toBe(false); expect(checkpoints()).toEqual([]);
    expect(database.prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
    expect((database.pragma("table_info(receipts)") as Array<{ name: string }>).map(column => column.name)).not.toContain("broken");
    database.close(); expect(open().prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
  });

  it("refuses to commit an upgrade when the checkpoint disk is full", () => {
    const { database, guard } = fixture(), mkdir = fs.mkdirSync;
    vi.spyOn(fs, "mkdirSync").mockImplementation(((location, ...args) => {
      if (String(location).endsWith(DATABASE_CHECKPOINT_DIRECTORY)) throw Object.assign(Error("fixture disk full"), { code: "ENOSPC" });
      return Reflect.apply(mkdir, fs, [location, ...args]);
    }) as typeof fs.mkdirSync);
    expect(() => guard.run("disk-full", () => database.exec("CREATE TABLE forbidden_partial_upgrade (id TEXT); UPDATE receipts SET status = 'retry'"))).toThrow(/快照未完成/);
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'forbidden_partial_upgrade'").get()).toBeUndefined();
    expect(database.prepare("SELECT status FROM receipts").get()).toEqual({ status: "unknown" });
    expect(database.inTransaction).toBe(false);
  });

  it("retains incomplete checkpoint evidence and rolls back when the manifest cannot be written", () => {
    const { database, guard } = fixture(), write = fs.writeFileSync;
    vi.spyOn(fs, "writeFileSync").mockImplementation(((location, ...args) => {
      if (path.basename(String(location)) === "manifest.json") throw Object.assign(Error("fixture write failed"), { code: "EIO" });
      return Reflect.apply(write, fs, [location, ...args]);
    }) as typeof fs.writeFileSync);
    expect(() => guard.run("manifest-failed", () => database.exec("CREATE TABLE new_feature (id TEXT)"))).toThrow(/保留待核对目录/);
    expect(checkpoints()).toEqual([]);
    const pending = fs.readdirSync(path.join(root, DATABASE_CHECKPOINT_DIRECTORY)); expect(pending).toHaveLength(1); expect(pending[0]).toMatch(/^\.pending-/);
    expect(fs.readdirSync(path.join(root, DATABASE_CHECKPOINT_DIRECTORY, pending[0]))).toEqual(["database.sqlite3"]);
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'new_feature'").get()).toBeUndefined();
  });

  it("stops a later migration if the retained baseline is damaged", () => {
    const { database, guard } = fixture(); guard.run("first-upgrade", () => database.exec("CREATE TABLE first_feature (id TEXT)"));
    const saved = guard.checkpoint!; fs.appendFileSync(path.join(saved.directory, "database.sqlite3"), "fixture corruption");
    expect(() => inspectDatabaseMigrationCheckpoint(saved.directory)).toThrow(/大小或内容哈希/);
    expect(() => guard.run("second-upgrade", () => database.exec("CREATE TABLE second_feature (id TEXT)"))).toThrow(/大小或内容哈希/);
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'first_feature'").get()).toEqual({ name: "first_feature" });
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'second_feature'").get()).toBeUndefined();
  });

  it("refuses extra files and forged path-bearing manifest fields", () => {
    const { database, guard } = fixture(); guard.run("fixture-upgrade", () => database.exec("CREATE TABLE new_feature (id TEXT)"));
    const directory = guard.checkpoint!.directory, manifestPath = path.join(directory, "manifest.json");
    fs.writeFileSync(path.join(directory, "unexpected"), "not a valid checkpoint");
    expect(() => inspectDatabaseMigrationCheckpoint(directory)).toThrow(/额外文件/);
    fs.unlinkSync(path.join(directory, "unexpected"));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); manifest.file = "../../outside.sqlite3";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    expect(() => inspectDatabaseMigrationCheckpoint(directory)).toThrow();
  });

  it("does not return a verified receipt if the payload changes after hashing", () => {
    const { database, guard } = fixture(); guard.run("fixture-upgrade", () => database.exec("CREATE TABLE new_feature (id TEXT)"));
    const directory = guard.checkpoint!.directory, payload = path.join(directory, "database.sqlite3"), pragma = Sqlite.prototype.pragma;
    let changed = false;
    vi.spyOn(Sqlite.prototype, "pragma").mockImplementation(function (this: Database, ...args: Parameters<typeof pragma>) {
      const result = Reflect.apply(pragma, this, args);
      if (!changed && args[0] === "integrity_check" && path.resolve(this.name) === payload) {
        changed = true; const stat = fs.statSync(payload); fs.utimesSync(payload, stat.atime, new Date(stat.mtimeMs + 60_000));
      }
      return result;
    });
    expect(() => inspectDatabaseMigrationCheckpoint(directory)).toThrow(/核对期间/); expect(changed).toBe(true);
  });

  it("refuses a linked destination directory and does not write into its target", () => {
    const { database, guard } = fixture(), elsewhere = path.join(root, "elsewhere"); fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(root, DATABASE_CHECKPOINT_DIRECTORY), process.platform === "win32" ? "junction" : "dir");
    expect(() => guard.run("linked-root", () => database.exec("CREATE TABLE new_feature (id TEXT)"))).toThrow(/快照未完成/);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'new_feature'").get()).toBeUndefined();
  });

  it("refuses multiply-linked source databases and snapshot payloads", () => {
    const { database, guard } = fixture(), sourceLink = path.join(root, "linked-source.sqlite3"); fs.linkSync(file, sourceLink);
    expect(() => guard.run("linked-source", () => database.exec("CREATE TABLE new_feature (id TEXT)"))).toThrow(/快照未完成/);
    fs.unlinkSync(sourceLink);
    guard.run("ordinary-source", () => database.exec("CREATE TABLE new_feature (id TEXT)"));
    const saved = guard.checkpoint!; fs.linkSync(path.join(saved.directory, "database.sqlite3"), path.join(root, "linked-snapshot.sqlite3"));
    expect(() => inspectDatabaseMigrationCheckpoint(saved.directory)).toThrow(/独立的普通文件/);
  });

  it("rolls back nested and asynchronous migration misuse, and supports ephemeral in-memory tests", () => {
    const { database, guard } = fixture();
    expect(() => database.transaction(() => guard.run("nested", () => database.exec("CREATE TABLE invalid (id TEXT)")))()).toThrow(/业务事务/);
    expect(() => guard.run("async-invalid", () => { database.exec("CREATE TABLE invalid (id TEXT)"); return Promise.resolve(); })).toThrow(/同步完成/);
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'invalid'").get()).toBeUndefined();
    expect(() => guard.run("../../bad", () => undefined)).toThrow(/范围无效/);
    const memory = open(":memory:"), transient = new DatabaseMigrationGuard(memory);
    transient.run("fresh", () => memory.exec("CREATE TABLE ephemeral (id TEXT)"));
    transient.run("next", () => memory.exec("ALTER TABLE ephemeral ADD COLUMN text TEXT"));
    expect(transient.checkpoint).toBeNull();
  });

  it("actually guards core upgrades before AI schemas and keeps newer paid receipts on normal restart", () => {
    const raw = open(); raw.exec("CREATE TABLE legacy_notes (text TEXT); INSERT INTO legacy_notes VALUES ('preserve me')"); raw.close();
    let database = app(); const saved = database.migrationCheckpoint!; expect(saved.scope).toBe("core");
    let store = new AiStore(database, codec); const conversation = store.create().conversation;
    const paid = { id: "newer-paid-receipt", status: "attention", error: "unknown receipt, never replay" };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(paid.id, conversation.id, "plan", 1, "project", "attention", JSON.stringify(paid), "{}");
    new AiCreativeContextService(store);
    expect(database.migrationCheckpoint).toEqual(saved); expect(checkpoints()).toHaveLength(1);
    database.close(); database = app(); store = new AiStore(database, codec); new AiCreativeContextService(store);
    expect(database.migrationCheckpoint).toBeNull(); expect(checkpoints()).toHaveLength(1);
    expect(database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE id = ?").get(paid.id)).toEqual({ data_json: JSON.stringify(paid) });
    expect(store.getConversation(conversation.id).title).toBe("新的导演对话");
    expect(database.db.prepare("SELECT text FROM legacy_notes").get()).toEqual({ text: "preserve me" });
  });
});
