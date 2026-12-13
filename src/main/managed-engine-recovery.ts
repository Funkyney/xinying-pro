import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { validDirectorModel } from "./ai/model-catalog";

export interface ManagedEngineEntry { path: string; directory: boolean; bytes?: number; sha256?: string }
export interface ManagedEngineRecoveryResult {
  scope: "owned-engine-rollout-locations-not-complete-restore";
  databases: Array<{ path: string; beforeRowsSha256: string; afterRowsSha256: string; schemaSha256: string }>;
  changes: Array<{ database: string; threadId: string; relativePath: string }>;
  removedWalPaths: string[];
  otherDatabaseValuesPreserved: true;
  permitsActivation: false;
}
const DB = /^ai-director\/engine\/(state|thread_history)_([0-9]+)\.sqlite$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const invalid = () => Error("私有引擎恢复结构、历史或路径不支持；副本继续禁止启用，没有重放任务");
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const cell = (value: unknown): unknown => Buffer.isBuffer(value) ? ["blob", value.toString("base64")] : [typeof value, value === null ? null : String(value)];
const key = (table: string, row: bigint, column: string) => JSON.stringify([table, String(row), column]);
const normalizeSql = (sql: string) => sql.replace(/\s+/g, " ").trim();
// Exact bundled 0.172 schema triggers. None fires on rollout_path updates.
// Names alone are NOT trusted: an altered body or any additional trigger fails.
const KNOWN_TRIGGERS = new Map([
  ["thread_realtime_items_projection_cleanup", "CREATE TRIGGER thread_realtime_items_projection_cleanup AFTER DELETE ON thread_history_projection_state BEGIN DELETE FROM thread_realtime_items WHERE thread_id = OLD.thread_id; END"],
  ["threads_created_at_ms_after_insert", "CREATE TRIGGER threads_created_at_ms_after_insert AFTER INSERT ON threads WHEN NEW.created_at_ms IS NULL BEGIN UPDATE threads SET created_at_ms = NEW.created_at * 1000 WHERE id = NEW.id; END"],
  ["threads_updated_at_ms_after_insert", "CREATE TRIGGER threads_updated_at_ms_after_insert AFTER INSERT ON threads WHEN NEW.updated_at_ms IS NULL BEGIN UPDATE threads SET updated_at_ms = NEW.updated_at * 1000 WHERE id = NEW.id; END"],
  ["threads_created_at_ms_after_update", "CREATE TRIGGER threads_created_at_ms_after_update AFTER UPDATE OF created_at ON threads WHEN NEW.created_at != OLD.created_at AND NEW.created_at_ms IS OLD.created_at_ms BEGIN UPDATE threads SET created_at_ms = NEW.created_at * 1000 WHERE id = NEW.id; END"],
  ["threads_updated_at_ms_after_update", "CREATE TRIGGER threads_updated_at_ms_after_update AFTER UPDATE OF updated_at ON threads WHEN NEW.updated_at != OLD.updated_at AND NEW.updated_at_ms IS OLD.updated_at_ms BEGIN UPDATE threads SET updated_at_ms = NEW.updated_at * 1000 WHERE id = NEW.id; END"],
  ["threads_recency_at_after_insert", "CREATE TRIGGER threads_recency_at_after_insert AFTER INSERT ON threads WHEN NEW.recency_at_ms = 0 BEGIN UPDATE threads SET recency_at = NEW.updated_at, recency_at_ms = COALESCE(NEW.updated_at_ms, NEW.updated_at * 1000) WHERE id = NEW.id; END"],
]);

function layout(database: Sqlite.Database) {
  const schema = database.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all() as Array<{ type: string; name: string; sql: string | null }>;
  if (schema.length > 1000 || schema.some(item => item.type === "trigger" && KNOWN_TRIGGERS.get(item.name) !== normalizeSql(item.sql ?? "") || item.type === "view" || item.type === "table" && !/^CREATE\s+TABLE\s/i.test(item.sql ?? ""))) throw invalid();
  const tables = schema.filter(item => item.type === "table").map(item => {
    const columns = database.prepare(`PRAGMA table_xinfo(${quote(item.name)})`).all() as Array<{ name: string; hidden: number }>;
    const table = database.prepare("SELECT wr FROM pragma_table_list WHERE schema='main' AND name=?").get(item.name) as { wr: number };
    if (table.wr !== 0 || columns.length > 100 || !columns.length || columns.some(column => column.hidden || ["rowid", "_rowid_", "oid"].includes(column.name.toLowerCase()))) throw invalid();
    return { name: item.name, columns: columns.map(column => column.name) };
  });
  return { tables, schemaSha256: digest(schema) };
}
function rowsDigest(database: Sqlite.Database, schema: ReturnType<typeof layout>, replacements: Map<string, string>, check: () => void): string {
  const hash = createHash("sha256"); let count = 0, bytes = 0, found = 0;
  for (const table of schema.tables) {
    check(); hash.update(JSON.stringify(table));
    const names = table.columns.map(quote), length = names.map(name => `COALESCE(length(CAST(${name} AS BLOB)),0)`).join("+");
    const sizes = database.prepare(`SELECT rowid AS ordinal,${length} AS bytes FROM ${quote(table.name)} ORDER BY rowid`).safeIntegers(true);
    const read = database.prepare(`SELECT ${names.join(",")} FROM ${quote(table.name)} WHERE rowid=?`).safeIntegers(true);
    for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
      check(); if (++count > 100000 || size.bytes < 0n || size.bytes > 4n * 1024n ** 2n || size.bytes > BigInt(64 * 1024 ** 2 - bytes)) throw Error("私有引擎恢复核对超限，未截断历史或启用副本");
      bytes += Number(size.bytes); const row = read.get(size.ordinal) as Record<string, unknown>;
      hash.update(JSON.stringify([String(size.ordinal), table.columns.map(column => {
        const replacement = replacements.get(key(table.name, size.ordinal, column)); if (replacement !== undefined) found++;
        return cell(replacement ?? row[column]);
      })]));
    }
  }
  if (found !== replacements.size) throw invalid(); check(); return hash.digest("hex");
}
function rolloutRelative(originalRoot: string, original: string): string {
  if (typeof original !== "string" || original.length > 8192 || original.includes("\0")) throw invalid();
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(originalRoot), format = windows ? path.win32 : path.posix;
  const plain = (value: string) => windows ? value.replace(/^\\\\\?\\/, "") : value;
  const root = plain(originalRoot), old = plain(original);
  if (!format.isAbsolute(root) || !format.isAbsolute(old)) throw invalid();
  const relative = format.relative(format.join(root, "ai-director", "engine"), old).replace(/\\/g, "/");
  if (!/^(?:sessions|archived_sessions)\//.test(relative) || relative.split("/").some(part => !part || part === "." || part === ".." || /[\u0000-\u001f:]/.test(part))) throw invalid();
  return `ai-director/engine/${relative}`;
}
function ordinaryFile(root: string, relative: string): string {
  let cursor = root;
  for (const part of relative.split("/")) {
    cursor = path.join(cursor, part); const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink() || !stat.isFile() && !stat.isDirectory() || stat.isFile() && stat.nlink !== 1 || path.relative(fs.realpathSync(cursor), path.resolve(cursor))) throw invalid();
  }
  if (!fs.lstatSync(cursor).isFile()) throw invalid(); return cursor;
}
function assertRollout(root: string, relative: string, id: string): void {
  const file = ordinaryFile(root, relative), fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(1024 * 1024), size = fs.readSync(fd, buffer, 0, buffer.length, 0), end = buffer.subarray(0, size).indexOf(10);
    if (end < 0) throw invalid();
    const meta = JSON.parse(buffer.toString("utf8", 0, end));
    if (meta.type !== "session_meta" || meta.payload?.id !== id || meta.payload?.model_provider !== "xinying_pro") throw invalid();
  } finally { fs.closeSync(fd); }
}

/** INTERNAL: only after the backup host has copied and fully verified a NEW
 * held candidate. Never pass a live profile or archive. The caller guards and
 * re-hashes the entire candidate, intent and completion record. Only scalar
 * rollout_path is changed; JSONL, history values, grants, model/provider/cwd
 * and the application database remain unchanged. No engine is started here.
 * Only exact known non-rollout engine triggers are allowed; schema and whole-
 * database row digests reject additional SQL changes.
 */
export function rebindManagedEngineRollouts(dataDir: string, originalDataDir: string, entries: readonly ManagedEngineEntry[], check: () => void): ManagedEngineRecoveryResult {
  check();
  if (!path.isAbsolute(dataDir) || !path.isAbsolute(originalDataDir) && !path.win32.isAbsolute(originalDataDir) || path.resolve(dataDir) === path.resolve(originalDataDir)) throw invalid();
  const files = new Map(entries.filter(entry => !entry.directory).map(entry => [entry.path, entry]));
  const databases = [...files.keys()].filter(name => DB.test(name)).sort();
  if (databases.filter(name => DB.exec(name)![1] === "state").length !== 1 || databases.filter(name => DB.exec(name)![1] === "thread_history").length > 1 || databases.some(name => !/(?:state_5|thread_history_1)\.sqlite$/.test(name))) throw invalid();
  const result: ManagedEngineRecoveryResult = { scope: "owned-engine-rollout-locations-not-complete-restore", databases: [], changes: [], removedWalPaths: [], otherDatabaseValuesPreserved: true, permitsActivation: false };
  // Handle history first; the state writer can require the known paginated
  // tables. Opening/checkpointing only changes the NEW copied database files.
  const paginatedThreads = new Set<string>();
  for (const name of [...databases].sort((a, b) => Number(DB.exec(a)![1] === "state") - Number(DB.exec(b)![1] === "state"))) {
    check(); const file = ordinaryFile(dataDir, name), database = new Sqlite(file, { fileMustExist: true });
    try {
      database.pragma("trusted_schema = OFF"); database.pragma("synchronous = FULL");
      const schema = layout(database), before = rowsDigest(database, schema, new Map(), check), replacements = new Map<string, string>();
      if (name.endsWith("thread_history_1.sqlite")) {
        for (const table of ["thread_turns", "thread_items", "thread_history_projection_state"]) {
          if (!schema.tables.find(item => item.name === table)?.columns.includes("thread_id")) throw invalid();
          for (const row of database.prepare(`SELECT DISTINCT thread_id FROM ${quote(table)} LIMIT 100001`).iterate() as Iterable<{ thread_id: string }>) {
            check(); if (!UUID.test(row.thread_id) || paginatedThreads.size >= 100000) throw invalid(); paginatedThreads.add(row.thread_id);
          }
        }
      } else {
        const threads = schema.tables.find(table => table.name === "threads");
        if (!["id", "rollout_path", "history_mode", "model_provider", "model"].every(column => threads?.columns.includes(column))) throw invalid();
        for (const row of database.prepare("SELECT rowid AS ordinal,id,rollout_path,history_mode,model_provider,model FROM threads ORDER BY rowid").safeIntegers(true).iterate() as Iterable<{ ordinal: bigint; id: string; rollout_path: string; history_mode: string; model_provider: string; model: string | null }>) {
          check();
          if (!UUID.test(row.id) || row.model_provider !== "xinying_pro" || !validDirectorModel(row.model) || !["legacy", "paginated"].includes(row.history_mode)) throw invalid();
          // Empty newly-created threads need no completed history; a paginated
          // thread with records must never silently lose its history database.
          if (row.history_mode === "paginated" && !databases.some(name => name.endsWith("thread_history_1.sqlite"))) throw invalid();
          const relative = rolloutRelative(originalDataDir, row.rollout_path);
          if (!files.has(relative) || !relative.endsWith(".jsonl")) throw invalid();
          assertRollout(dataDir, relative, row.id);
          replacements.set(key("threads", row.ordinal, "rollout_path"), path.join(dataDir, ...relative.split("/")));
          result.changes.push({ database: name, threadId: row.id, relativePath: relative });
          paginatedThreads.delete(row.id);
        }
        if (paginatedThreads.size) throw invalid();
      }
      const expected = rowsDigest(database, schema, replacements, check);
      database.transaction(() => {
        for (const change of result.changes.filter(change => change.database === name)) {
          check(); const result = database.prepare("UPDATE threads SET rollout_path=? WHERE id=?").run(path.join(dataDir, ...change.relativePath.split("/")), change.threadId);
          if (result.changes !== 1) throw invalid();
        }
        if (rowsDigest(database, schema, new Map(), check) !== expected || layout(database).schemaSha256 !== schema.schemaSha256) throw invalid();
        check();
      }).immediate();
      if (database.pragma("integrity_check", { simple: true }) !== "ok" || database.pragma("journal_mode = DELETE", { simple: true }) !== "delete") throw invalid();
      const after = rowsDigest(database, schema, new Map(), check); if (after !== expected) throw invalid();
      result.databases.push({ path: name, beforeRowsSha256: before, afterRowsSha256: after, schemaSha256: schema.schemaSha256 });
    } finally { database.close(); }
    check();
    if (["-wal", "-shm", "-journal"].some(suffix => fs.existsSync(`${file}${suffix}`))) throw invalid();
    if (files.has(`${name}-wal`)) result.removedWalPaths.push(`${name}-wal`);
  }
  check(); return result;
}
