import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite, { type Database } from "better-sqlite3";
import { z } from "zod";

const FORMAT = "xinying-sqlite-migration-checkpoint";
export const DATABASE_CHECKPOINT_DIRECTORY = "database-migration-backups";
const FILE = "database.sqlite3";
const manifestSchema = z.object({
  format: z.literal(FORMAT), version: z.literal(1), scope: z.string().min(1).max(100),
  createdAt: z.string().datetime(), sourceName: z.string().min(1).max(255),
  schemaVersion: z.number().int().nonnegative(), snapshotSchemaVersion: z.number().int().nonnegative(),
  schemaSha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive().safe(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), coverage: z.literal("sqlite-only"),
  restorePolicy: z.literal("manual-only-no-replay"),
}).strict();
export type DatabaseMigrationCheckpoint = z.infer<typeof manifestSchema> & { directory: string };
const identity = (stat: fs.Stats) => `${stat.dev}:${stat.ino}`;
const stamp = (stat: fs.Stats) => `${identity(stat)}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const equalPath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

function ordinaryDirectory(directory: string, device?: number): fs.Stats {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !equalPath(fs.realpathSync(directory), path.resolve(directory)) || (device !== undefined && stat.dev !== device)) {
    throw Error("数据库快照目录包含链接、跨挂载或非普通目录，未继续升级");
  }
  return stat;
}

function fingerprint(file: string): { bytes: number; sha256: string } {
  const original = fs.lstatSync(file);
  if (!original.isFile() || original.isSymbolicLink() || original.nlink !== 1) throw Error("数据库快照不是独立的普通文件");
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const initial = fs.fstatSync(descriptor);
    if (stamp(initial) !== stamp(original)) throw Error("数据库快照文件已变化");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
    let bytes = 0, read: number;
    while ((read = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) { hash.update(buffer.subarray(0, read)); bytes += read; }
    if (bytes !== initial.size || stamp(fs.fstatSync(descriptor)) !== stamp(initial) || stamp(fs.lstatSync(file)) !== stamp(initial)) throw Error("核对期间数据库快照已变化");
    return { bytes, sha256: hash.digest("hex") };
  } finally { fs.closeSync(descriptor); }
}

const schemaHash = (database: Database) => createHash("sha256").update(JSON.stringify(database.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name").all())).digest("hex");

function checkSqlite(file: string): { schemaVersion: number; schemaSha256: string } {
  const database = new Sqlite(file, { readonly: true, fileMustExist: true });
  try {
    database.pragma("trusted_schema = OFF");
    const checked = database.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (checked.length !== 1 || checked[0].integrity_check !== "ok") throw Error("数据库快照未通过完整性核对");
    return { schemaVersion: database.pragma("schema_version", { simple: true }) as number, schemaSha256: schemaHash(database) };
  } finally { database.close(); }
}

/** Read-only inspection of OUR local migration checkpoint, not an import or
 * restore API. A valid snapshot must never authorize replaying old paid jobs. */
export function inspectDatabaseMigrationCheckpoint(directory: string): DatabaseMigrationCheckpoint {
  const location = path.resolve(directory), parent = path.dirname(location);
  const parentStamp = ordinaryDirectory(parent);
  const before = ordinaryDirectory(location, parentStamp.dev);
  const names = fs.readdirSync(location).sort();
  if (JSON.stringify(names) !== JSON.stringify([FILE, "manifest.json"].sort())) throw Error("数据库快照文件清单不完整或包含额外文件");
  const manifestPath = path.join(location, "manifest.json"), manifestStat = fs.lstatSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink() || manifestStat.nlink !== 1 || manifestStat.size > 16 * 1024) throw Error("数据库快照清单无效");
  const manifest = manifestSchema.parse(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
  const file = path.join(location, FILE), payloadStamp = stamp(fs.lstatSync(file)), content = fingerprint(file);
  if (content.bytes !== manifest.bytes || content.sha256 !== manifest.sha256) throw Error("数据库快照大小或内容哈希不一致");
  const schema = checkSqlite(file);
  if (schema.schemaVersion !== manifest.snapshotSchemaVersion || schema.schemaSha256 !== manifest.schemaSha256) throw Error("数据库快照结构与清单不一致");
  if (identity(ordinaryDirectory(parent)) !== identity(parentStamp) || identity(ordinaryDirectory(location)) !== identity(before) || stamp(fs.lstatSync(manifestPath)) !== stamp(manifestStat) || stamp(fs.lstatSync(file)) !== payloadStamp) throw Error("核对期间数据库快照文件、目录或清单已变化");
  return { ...manifest, directory: location };
}

/** SQL-only migration boundary. The separate read-only SQLite connection sees
 * the pre-transaction committed database (including WAL), while BEGIN IMMEDIATE
 * excludes other writers. Never copy just the main file of a live WAL database.
 * The transaction CANNOT commit until a verified pre-change snapshot exists.
 * One snapshot is retained before the first structural/data migration per handle.
 * This intentionally does NOT claim to back up attachments or engine profiles. */
export class DatabaseMigrationGuard {
  private saved: DatabaseMigrationCheckpoint | null = null;
  constructor(private readonly database: Database) {}
  get checkpoint(): DatabaseMigrationCheckpoint | null { return this.saved ? { ...this.saved } : null; }

  run<T>(scope: string, operation: () => T): T {
    if (!/^[a-z][a-z0-9-]{0,99}$/.test(scope)) throw Error("数据库迁移范围无效");
    if (this.database.inTransaction) throw Error("数据库结构迁移不能嵌入业务事务");
    return this.database.transaction(() => {
      const before = this.database.pragma("schema_version", { simple: true }) as number;
      const changesBefore = this.database.prepare("SELECT total_changes() AS count").get() as { count: number };
      const existing = this.database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' LIMIT 1").get();
      const result = operation();
      if (result && typeof (result as { then?: unknown }).then === "function") throw Error("数据库结构迁移必须同步完成");
      const changed = this.database.pragma("schema_version", { simple: true }) !== before || (this.database.prepare("SELECT total_changes() AS count").get() as { count: number }).count !== changesBefore.count;
      if (changed && existing && this.database.name !== ":memory:" && this.database.name !== "") {
        if (!this.saved) this.saved = this.capture(scope, before);
        else {
          const verified = inspectDatabaseMigrationCheckpoint(this.saved.directory);
          if (JSON.stringify(verified) !== JSON.stringify(this.saved)) throw Error("本次启动的迁移前快照已变化，后续升级已回滚");
        }
      }
      return result;
    }).immediate();
  }

  private capture(scope: string, schemaVersion: number): DatabaseMigrationCheckpoint {
    let pending: string | undefined;
    try {
      const source = path.resolve(this.database.name), stat = fs.lstatSync(source);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("原数据库不是独立普通文件");
      const parent = fs.realpathSync(path.dirname(source));
      const root = path.join(parent, DATABASE_CHECKPOINT_DIRECTORY);
      try { fs.mkdirSync(root, { mode: 0o700 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      const parentStamp = ordinaryDirectory(parent), rootStamp = ordinaryDirectory(root, parentStamp.dev);
      pending = fs.mkdtempSync(path.join(root, ".pending-")); fs.chmodSync(pending, 0o700);
      ordinaryDirectory(pending, parentStamp.dev);
      const file = path.join(pending, FILE);
      const reader = new Sqlite(source, { readonly: true, fileMustExist: true, timeout: 5000 });
      let expectedSchema: string;
      try {
        if (reader.pragma("schema_version", { simple: true }) !== schemaVersion) throw Error("原数据库的已提交结构已变化");
        expectedSchema = schemaHash(reader);
        reader.prepare("VACUUM main INTO ?").run(file);
      } finally { reader.close(); }
      fs.chmodSync(file, 0o600);
      // VACUUM INTO rebuilds pages and can change the schema cookie. Compare
      // the actual SQL schema, not an assumption that those cookies are equal.
      const snapshotSchema = checkSqlite(file);
      if (snapshotSchema.schemaSha256 !== expectedSchema) throw Error("快照结构与升级前原数据库不一致");
      const content = fingerprint(file);
      const manifest = manifestSchema.parse({ format: FORMAT, version: 1, scope, createdAt: new Date().toISOString(),
        sourceName: path.basename(source), schemaVersion, snapshotSchemaVersion: snapshotSchema.schemaVersion,
        schemaSha256: expectedSchema, ...content, coverage: "sqlite-only", restorePolicy: "manual-only-no-replay" });
      const manifestPath = path.join(pending, "manifest.json");
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
      for (const candidate of [file, manifestPath]) {
        // FlushFileBuffers on Windows needs a writable handle. These are only
        // our newly-created checkpoint files, never the source database.
        const handle = fs.openSync(candidate, fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0)); try { fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
      }
      const sourceAfter = fs.lstatSync(source);
      if (!sourceAfter.isFile() || sourceAfter.isSymbolicLink() || sourceAfter.nlink !== 1 || identity(sourceAfter) !== identity(stat) || identity(ordinaryDirectory(parent)) !== identity(parentStamp) || identity(ordinaryDirectory(root)) !== identity(rootStamp)) throw Error("备份期间原数据库或目标目录身份已变化");
      // The complete manifest is written last; a failed .pending directory is
      // deliberately retained for diagnosis, not silently removed or reused.
      const complete = path.join(root, `checkpoint-${path.basename(pending).slice(".pending-".length)}`);
      fs.renameSync(pending, complete);
      pending = complete;
      if (process.platform !== "win32") for (const directory of [complete, root]) {
        const handle = fs.openSync(directory, fs.constants.O_RDONLY); try { fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
      }
      return inspectDatabaseMigrationCheckpoint(complete);
    } catch (error) {
      throw new Error(`数据库升级已回滚：迁移前快照未完成${pending ? `（保留待核对目录：${pending}）` : ""}。请检查磁盘空间和目录权限；不会自动恢复旧库或重提任务。`, { cause: error });
    }
  }
}
