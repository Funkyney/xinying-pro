import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Sqlite from "better-sqlite3";
import { z } from "zod";
import { MANAGED_RECOVERY_HOLD, assertNoManagedRecoveryHold } from "../core/recovery-hold";
import { MAX_RENDERER_RECOVERY_BYTES, RENDERER_RECOVERY_FILE, parseRendererRecovery, type RendererRecoverySnapshot } from "../shared/renderer-recovery";
import { compareManagedReceiptDatabases, managedReceiptDatabaseRevision, type ManagedReceiptComparison } from "./managed-receipt-comparison";
import { overlayManagedReceiptDatabases, type ManagedReceiptMergeResult, type ManagedReceiptMergeSelection } from "./managed-receipt-merge";
import { prepareManagedReceiptParents, type ManagedReceiptParentPreview } from "./managed-receipt-parents";
import { MANAGED_ORIGINAL_ROOTS, previewManagedFileReferences, type ManagedFileReferencePreview } from "./managed-file-references";
import { rebindManagedDatabaseFileReferences, selectManagedFileRebindReferences, type ManagedFileRebindResult, type ManagedFileRebindSelection } from "./managed-file-rebind";
import { previewManagedMixedFileReferences, type ManagedMixedFileReferencePreview } from "./managed-mixed-file-references";
import { rebindManagedEngineRollouts, type ManagedEngineRecoveryResult } from "./managed-engine-recovery";
import { MANAGED_BACKUP_COVERAGE, type ManagedBackupInspectionReport } from "../shared/managed-backup";

/** Explicitly owned payload only. Never recurse into a browser profile, a
 * private engine's auth/config, an external workspace, or the caller's home.
 * Creation/staging require a caller-owned idle/shutdown lease. The human-only
 * backup-and-exit host owns that lease; CLI/model tools cannot obtain one.
 * Read-only archive inspection instead holds a cancellable read-check lease;
 * it neither reads live app state nor asserts app-wide idle. */
export const MANAGED_BACKUP_ROOTS = ["assets", "shared-media", "portraits", "job-snapshots", "outputs", "ai-chat-attachments", "ai-file-history", "ai-script-runs", "ai-workbench-backups",
  "ai-director/engine/skills", "ai-director/skill-versions", "ai-director/engine/sessions", "ai-director/engine/archived_sessions", "ai-director/workspace"] as const;
const ORIGINAL_ROOTS = MANAGED_ORIGINAL_ROOTS;
// Paginated App Server threads keep their turn/item lineage in a separate
// thread_history database. Rollout JSONL and state_N alone are insufficient:
// the copied thread can be listed but neither read nor resumed at a new root.
// Copy only this owned history family (and its committed WAL), never engine
// auth/config, logs, queue, locks or another Codex installation's state.
const ENGINE_FILES = /^(?:(?:state|thread_history)_[0-9]+\.sqlite(?:-wal)?|session_index\.jsonl|history\.jsonl)$/;
const IMPORT_DIRECTORY = /^skill-import-[0-9a-f-]{36}$/;
const DATABASE = "xinying.sqlite3", FORMAT = "xinying-managed-data-snapshot";
const MAX_ENTRIES = 50_000, MAX_BYTES = 512 * 1024 ** 3, MAX_MANIFEST = 16 * 1024 ** 2;
const MAX_HOLD = 4096;
const RECOVERY_RECORD = "managed-recovery-stage.json";
const EXCLUSIONS = ["browser profiles and website credentials", "engine auth/config/profile/logs/caches", "external source folders and files", "renderer localStorage and unsaved UI drafts", "operating-system Trash", "older database-migration checkpoints", "unrecognized managed entries"] as const;
const RECOVERY_EXCLUSIONS = EXCLUSIONS.map(value => value === "renderer localStorage and unsaved UI drafts" ? "renderer storage outside selected recovery drafts; remembered consent and grants" : value);
const stamp = (s: fs.Stats) => `${s.dev}:${s.ino}:${s.mode}:${s.nlink}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
const identity = (s: fs.Stats) => `${s.dev}:${s.ino}:${s.mode}`;
const same = (a: string, b: string) => path.relative(a, b) === "";
const inside = (root: string, file: string) => { const relative = path.relative(root, file); return !relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
const portableKey = (value: string) => value.normalize("NFC").toLowerCase();

function safeRelative(value: string): boolean {
  return value.length > 0 && value.length <= 2048 && value.split("/").length <= 64 && value.split("/").every(part => part.length > 0 && part.length <= 255 && !/[\\:\u0000-\u001f<>"|?*]/.test(part) && ![".", ".."].includes(part)
    && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}
function allowedRoot(value: string): boolean {
  return (MANAGED_BACKUP_ROOTS as readonly string[]).includes(value) || value.startsWith("ai-director/engine/") && ENGINE_FILES.test(value.slice("ai-director/engine/".length))
    || value.startsWith("ai-director/") && IMPORT_DIRECTORY.test(value.slice("ai-director/".length));
}
const relative = z.string().refine(safeRelative, "备份路径无效");
const entrySchema = z.discriminatedUnion("directory", [
  z.object({ path: relative, directory: z.literal(true) }).strict(),
  z.object({ path: relative, directory: z.literal(false), bytes: z.number().int().nonnegative().safe(), sha256: z.string().regex(/^[a-f0-9]{64}$/), mode: z.number().int().min(0).max(0o777) }).strict(),
]);
const manifestSchema = z.object({ format: z.literal(FORMAT), version: z.union([z.literal(1), z.literal(2)]), id: z.string().uuid(), createdAt: z.string().datetime(), sourceDataDir: z.string().min(1).max(8192),
  scope: z.literal("managed-state-not-complete-app"), activation: z.literal("review-required-no-replay"), privacy: z.literal("private-local-data-not-encrypted-archive"),
  roots: z.array(z.object({ path: relative.refine(allowedRoot), present: z.boolean() }).strict()).max(MAX_ENTRIES),
  exclusions: z.array(z.string()).length(EXCLUSIONS.length), unrecognized: z.array(relative).max(10_000),
  entries: z.array(entrySchema).min(2).max(MAX_ENTRIES), bytes: z.number().int().positive().max(MAX_BYTES).safe(),
}).strict();
const holdSchema = z.object({ format: z.literal("xinying-managed-recovery-hold"), version: z.literal(1), backupId: z.string().uuid(), createdAt: z.string().datetime(), activation: z.literal("review-required-no-replay") }).strict();
type Manifest = z.infer<typeof manifestSchema>;
type Entry = z.infer<typeof entrySchema>;
type Item = { path: string; stat: fs.Stats };
export interface ManagedBackupControl { assertIdle(): void; signal: AbortSignal; rendererRecovery?: RendererRecoverySnapshot; progress?(state: { phase: "scan" | "copy" | "verify"; files: number; bytes: number }): void }
export interface ManagedBackupSummary { directory: string; id: string; createdAt: string; files: number; directories: number; bytes: number; token: string; exclusions: string[]; unrecognized: string[]; activation: "review-required-no-replay" }
export interface ManagedRecoveryStageSummary {
  directory: string; backupId: string; manifestToken: string; files: number; directories: number; bytes: number;
  scope: "managed-state-not-complete-app"; activation: "review-required-no-replay";
}
export interface ManagedRecoveryReceiptStageSummary extends ManagedRecoveryStageSummary {
  permitsActivation: false;
  databaseSha256: string; databaseBytes: number;
  receiptMerge: ManagedReceiptMergeResult;
}
export interface ManagedOriginalsPreview {
  scope: "additive-managed-originals-not-complete-restore"; policy: "add-missing-no-overwrite";
  backupId: string; currentBackupId: string; manifestToken: string; currentManifestToken: string; token: string;
  additions: Entry[]; conflicts: Array<{ path: string; currentPath: string; kind: "portable-path" | "type" | "contents" }>;
  files: number; directories: number; bytes: number; unchanged: number; backupOnly: number; excludedCurrentEntries: number;
  requiresFileReconciliation: true; requiresPermissionRevalidation: true; requiresPlatformRevalidation: true; requiresEngineReconciliation: true;
  activation: "review-required-no-replay"; permitsActivation: false;
}
export interface ManagedOriginalConflictResolution {
  scope: "explicit-keep-both-originals-not-complete-restore"; policy: "keep-backup-path-relocate-current-conflicts";
  originalsToken: string; manifestToken: string; currentManifestToken: string; token: string;
  additions: Entry[]; copies: Array<{ sourcePath: string; destinationPath: string }>;
  files: number; directories: number; bytes: number; relocatedEntries: number;
  requiresFileReconciliation: true; requiresReceiptReview: true; requiresPermissionRevalidation: true;
  requiresPlatformRevalidation: true; requiresEngineReconciliation: true;
  activation: "review-required-no-replay"; permitsActivation: false;
}
export interface ManagedOriginalsSelection extends ManagedReceiptMergeSelection { originalsToken: string; conflictResolutionToken?: string }
export interface ManagedRecoveryOriginalsStageSummary extends ManagedRecoveryReceiptStageSummary {
  candidateToken: string; originals: ManagedOriginalsPreview; conflictResolution?: ManagedOriginalConflictResolution;
}
export interface ManagedRecoveryFileRebindSummary extends ManagedRecoveryStageSummary {
  permitsActivation: false; databaseSha256: string; databaseBytes: number; fileRebind: ManagedFileRebindResult;
}
export interface ManagedRecoveryEngineSummary extends ManagedRecoveryStageSummary {
  engineRecovery: ManagedEngineRecoveryResult;
  permitsActivation: false;
}
export interface ManagedMixedRecoveryReferenceInput {
  directory: string; manifestToken: string; currentDirectory: string; currentManifestToken: string;
  candidateDirectory: string; candidateToken: string; destination: string;
}

function current(control: ManagedBackupControl): void { control.signal.throwIfAborted(); control.assertIdle(); }
function ordinary(file: string, device?: number): fs.Stats {
  const stat = fs.lstatSync(file);
  // The native resolver checks the same final canonical path without walking
  // every path component again in JavaScript for each nested evidence guard.
  // Do not cache this result: replacements/junctions must still fail closed.
  if (stat.isSymbolicLink() || !stat.isDirectory() && !stat.isFile() || stat.isFile() && stat.nlink !== 1 || !same(fs.realpathSync.native(file), path.resolve(file)) || device !== undefined && device !== stat.dev) throw Error("资料备份拒绝链接、特殊文件、挂载跳转或位置变化");
  return stat;
}
function folder(file: string): fs.Stats { const stat = ordinary(file); if (!stat.isDirectory()) throw Error("请选择普通文件夹"); return stat; }
function nullable(file: string): fs.Stats | null { try { return fs.lstatSync(file); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; } }
function checkParents(root: string, file: string, device: number): void {
  if (!inside(root, file)) throw Error("资料路径超出指定根目录");
  folder(root);
  let cursor = root;
  for (const part of path.relative(root, path.dirname(file)).split(path.sep).filter(Boolean)) { cursor = path.join(cursor, part); if (!ordinary(cursor, device).isDirectory()) throw Error("资料父路径不是文件夹"); }
}
function optionalOwned(root: string, relativePath: string, device: number): fs.Stats | null {
  let cursor = root; const parts = relativePath.split("/");
  for (let index = 0; index < parts.length; index++) {
    cursor = path.join(cursor, parts[index]); if (!nullable(cursor)) return null;
    const stat = ordinary(cursor, device); if (index < parts.length - 1 && !stat.isDirectory()) throw Error("资料父路径不是普通目录");
    if (index === parts.length - 1) return stat;
  }
  return null;
}
function privateName(file: string): boolean { return /^(?:\.env(?:\..*)?|auth\.json|credentials(?:\.json)?|id_(?:rsa|ed25519)(?:\.pub)?|.*\.(?:pem|p12|pfx|key))$/i.test(path.basename(file)); }
function assertStamp(file: string, stat: fs.Stats): void { if (stamp(ordinary(file, stat.dev)) !== stamp(stat)) throw Error("资料在备份期间变化，未完成快照"); }
async function fileHash(file: string, control: ManagedBackupControl): Promise<{ sha256: string; bytes: number }> {
  current(control); const stat = ordinary(file); if (!stat.isFile()) throw Error("备份条目不是普通文件");
  const input = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await input.stat()) !== stamp(stat)) throw Error("打开备份资料时文件变化");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(256 * 1024); let offset = 0;
    while (offset < stat.size) { current(control); const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, stat.size - offset), offset); if (!bytesRead) throw Error("备份资料被截短"); hash.update(buffer.subarray(0, bytesRead)); offset += bytesRead; }
    current(control); assertStamp(file, stat); if (stamp(await input.stat()) !== stamp(stat)) throw Error("读取备份资料期间变化");
    return { sha256: hash.digest("hex"), bytes: offset };
  } finally { await input.close(); }
}
async function durableJson(file: string, raw: string): Promise<void> {
  const handle = await fs.promises.open(file, "wx", 0o600);
  try { await handle.writeFile(raw, "utf8"); await handle.sync(); } finally { await handle.close(); }
}
async function copyManagedFile(original: string, output: string, stat: fs.Stats, control: ManagedBackupControl, guard: () => void, mode = stat.mode & 0o777): Promise<{ bytes: number; sha256: string; mode: number }> {
  guard(); assertStamp(original, stat);
  const input = await fs.promises.open(original, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await input.stat()) !== stamp(stat)) throw Error("打开备份原件时身份变化");
    const destination = await fs.promises.open(output, "wx", 0o600);
    try {
      const outputStat = await destination.stat(), buffer = Buffer.allocUnsafe(256 * 1024), hash = createHash("sha256"); let offset = 0;
      while (offset < stat.size) {
        guard(); if (identity(ordinary(output, outputStat.dev)) !== identity(outputStat)) throw Error("备份文件已被替换");
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, stat.size - offset), offset); if (!bytesRead) throw Error("备份原件被截短");
        hash.update(buffer.subarray(0, bytesRead)); let written = 0;
        while (written < bytesRead) {
          guard(); const result = await destination.write(buffer, written, bytesRead - written, offset + written);
          if (!result.bytesWritten) throw Error("备份写入未完成"); written += result.bytesWritten;
        }
        offset += bytesRead;
      }
      guard(); assertStamp(original, stat); if (stamp(await input.stat()) !== stamp(stat)) throw Error("复制备份期间源文件变化");
      await destination.chmod(mode); await destination.sync();
      if (identity(ordinary(output, outputStat.dev)) !== identity(await destination.stat())) throw Error("写入的备份文件位置变化");
      return { bytes: offset, sha256: hash.digest("hex"), mode };
    } finally { await destination.close(); }
  } finally { await input.close(); }
}
function validateManifest(value: unknown): Manifest {
  const manifest = manifestSchema.parse(value), roots = new Map(manifest.roots.map(root => [root.path, root.present]));
  if (roots.size !== manifest.roots.length || MANAGED_BACKUP_ROOTS.some(root => !roots.has(root)) || JSON.stringify(manifest.exclusions) !== JSON.stringify(manifest.version === 2 ? RECOVERY_EXCLUSIONS : EXCLUSIONS)) throw Error("备份范围清单不完整或被修改");
  const entries = new Map<string, Entry>(), folded = new Set<string>(); let bytes = 0;
  for (const entry of manifest.entries) {
    const normalized = portableKey(entry.path);
    if (privateName(entry.path)) throw Error("备份包含敏感命名资料");
    if (entries.has(entry.path) || folded.has(normalized)) throw Error("备份包含重复或跨平台大小写冲突路径");
    if (![DATABASE, MANAGED_RECOVERY_HOLD, ...(manifest.version === 2 ? [RENDERER_RECOVERY_FILE] : [])].includes(entry.path) && !manifest.roots.some(root => root.present && (entry.path === root.path || entry.path.startsWith(`${root.path}/`)))) throw Error("备份文件超出声明的资料范围");
    entries.set(entry.path, entry); folded.add(normalized); if (!entry.directory) bytes += entry.bytes;
  }
  if (!Number.isSafeInteger(bytes) || bytes !== manifest.bytes || !entries.has(DATABASE) || entries.get(DATABASE)!.directory || !entries.has(MANAGED_RECOVERY_HOLD) || entries.get(MANAGED_RECOVERY_HOLD)!.directory) throw Error("备份字节或数据库／恢复门禁清单无效");
  if (manifest.version === 2 && (!entries.has(RENDERER_RECOVERY_FILE) || entries.get(RENDERER_RECOVERY_FILE)!.directory)) throw Error("备份缺少本次界面恢复资料");
  for (const root of manifest.roots) if (root.present !== entries.has(root.path)) throw Error("备份根目录有缺失或存在性不一致");
  // Parent containers (ai-director/engine) are synthesized and not arbitrary
  // user payloads; every other parent must be a declared directory entry.
  for (const entry of manifest.entries) for (let parent = path.posix.dirname(entry.path); parent !== "."; parent = path.posix.dirname(parent)) {
    if (!["ai-director", "ai-director/engine"].includes(parent) && !entries.get(parent)?.directory) throw Error("备份文件缺少父目录清单");
  }
  return manifest;
}
function total(entries: Entry[]) { return { files: entries.filter(entry => !entry.directory).length, directories: entries.filter(entry => entry.directory).length, bytes: entries.reduce((sum, entry) => sum + (entry.directory ? 0 : entry.bytes), 0) }; }
function summary(directory: string, manifest: Manifest, raw: string): ManagedBackupSummary { return { directory, id: manifest.id, createdAt: manifest.createdAt, ...total(manifest.entries), token: createHash("sha256").update(raw).digest("hex"), exclusions: [...manifest.exclusions], unrecognized: [...manifest.unrecognized], activation: manifest.activation }; }

/** No fallback to external originals. No mutation of source data. Incomplete
 * destinations are retained, never recursively deleted, reused or published. */
export async function createManagedDataBackup(sourceDataDir: string, destination: string, control: ManagedBackupControl): Promise<ManagedBackupSummary> {
  current(control); if (!path.isAbsolute(sourceDataDir) || !path.isAbsolute(destination)) throw Error("备份需要明确的绝对路径");
  const rendererRaw = control.rendererRecovery === undefined ? undefined : JSON.stringify(parseRendererRecovery(control.rendererRecovery));
  const source = path.resolve(sourceDataDir), target = path.resolve(destination), sourceStat = folder(source), targetParent = path.dirname(target), parentStat = folder(targetParent);
  if (inside(source, target) || inside(target, source) || nullable(target)) throw Error("备份目标必须是资料目录外、尚不存在的新目录，不能合并或覆盖");
  const databaseFile = path.join(source, DATABASE); assertNoManagedRecoveryHold(databaseFile); const databaseStat = ordinary(databaseFile, sourceStat.dev);
  if (!databaseStat.isFile()) throw Error("指定资料目录没有独立的心影数据库");
  const roots: Manifest["roots"] = MANAGED_BACKUP_ROOTS.map(value => ({ path: value, present: false }));
  const engine = path.join(source, "ai-director", "engine"), aiRoot = path.join(source, "ai-director");
  const discovered: Array<{ directory: string; stat: fs.Stats | null }> = [], additionalUnknown: string[] = [];
  for (const [directory, prefix, accept, known] of [[engine, "ai-director/engine/", (name: string) => ENGINE_FILES.test(name), ["skills", "sessions", "archived_sessions", "auth.json", "config.toml", "logs", "tmp"]], [aiRoot, "ai-director/", (name: string) => IMPORT_DIRECTORY.test(name), ["engine", "skill-versions", "workspace", "profile", "api-diagnostics"]]] as const) {
    const stat = optionalOwned(source, prefix.slice(0, -1), sourceStat.dev); discovered.push({ directory, stat });
    if (stat) { folder(directory); for (const name of await fs.promises.readdir(directory)) {
      if (accept(name)) roots.push({ path: `${prefix}${name}`, present: false });
      else if (!(known as readonly string[]).includes(name)) additionalUnknown.push(`${prefix}${name}`);
    } }
  }
  const knownTop = new Set([...MANAGED_BACKUP_ROOTS.map(value => value.split("/")[0]), DATABASE, `${DATABASE}-wal`, `${DATABASE}-shm`, "browser-profile", "logs", "database-migration-backups"]);
  const sourceNames = () => fs.readdirSync(source).filter(name => ![`${DATABASE}-wal`, `${DATABASE}-shm`].includes(name)).sort();
  const originalNames = JSON.stringify(sourceNames());
  const unrecognized = [...sourceNames().filter(name => !knownTop.has(name)), ...additionalUnknown];
  const items: Item[] = [], folded = new Set<string>(); let allBytes = 0;
  async function scan(relativePath: string, depth: number): Promise<void> {
    current(control); if (!safeRelative(relativePath) || privateName(relativePath) || depth > 64 || items.length >= MAX_ENTRIES - (rendererRaw === undefined ? 2 : 3)) throw Error("资料范围含敏感命名、无效路径或超出备份上限，未截断备份");
    const key = portableKey(relativePath); if (folded.has(key)) throw Error("资料存在跨平台大小写或Unicode冲突"); folded.add(key);
    const file = path.join(source, ...relativePath.split("/")); checkParents(source, file, sourceStat.dev); const stat = ordinary(file, sourceStat.dev);
    items.push({ path: relativePath, stat });
    if (stat.isFile()) { allBytes += stat.size; if (!Number.isSafeInteger(allBytes) || allBytes > MAX_BYTES) throw Error("资料超过512GB单次备份上限，未截断处理"); }
    else { const directory = await fs.promises.opendir(file); try { let entry: fs.Dirent | null; while ((entry = await directory.read())) await scan(`${relativePath}/${entry.name}`, depth + 1); } finally { await directory.close(); } }
    assertStamp(file, stat);
  }
  for (const root of roots) if (optionalOwned(source, root.path, sourceStat.dev)) { root.present = true; await scan(root.path, 0); }
  current(control); control.progress?.({ phase: "scan", files: items.filter(item => item.stat.isFile()).length, bytes: allBytes });
  const walStat = optionalOwned(source, `${DATABASE}-wal`, sourceStat.dev);
  if (walStat && !walStat.isFile()) throw Error("数据库日志不是普通文件");
  const estimatedBytes = allBytes + databaseStat.size + (walStat?.size ?? 0) + (rendererRaw === undefined ? 0 : Buffer.byteLength(rendererRaw));
  const capacity = await fs.promises.statfs(targetParent, { bigint: true });
  if (capacity.bavail * capacity.bsize < BigInt(estimatedBytes) + 64n * 1024n * 1024n) throw Error("目标磁盘不足以容纳完整资料与64MB余量，未创建备份");
  if (identity(folder(targetParent)) !== identity(parentStat)) throw Error("备份目标父目录已变化");
  fs.mkdirSync(target, { mode: 0o700 }); const targetStat = folder(target), payload = path.join(target, "payload"); fs.mkdirSync(payload, { mode: 0o700 }); const payloadStat = folder(payload);
  const id = randomUUID(), createdAt = new Date().toISOString();
  const hold = JSON.stringify({ format: "xinying-managed-recovery-hold", version: 1, backupId: id, createdAt, activation: "review-required-no-replay" });
  await durableJson(path.join(payload, MANAGED_RECOVERY_HOLD), hold);
  const destinationGuard = () => { current(control); if (identity(folder(targetParent)) !== identity(parentStat) || identity(folder(target)) !== identity(targetStat) || identity(folder(payload)) !== identity(payloadStat)) throw Error("备份目标身份已变化"); };
  const entries: Entry[] = [], reader = new Sqlite(databaseFile, { readonly: true, fileMustExist: true });
  const version = reader.pragma("data_version", { simple: true });
  try {
    reader.exec("BEGIN"); reader.prepare("SELECT count(*) FROM sqlite_schema").get();
    await reader.backup(path.join(payload, DATABASE), { progress: () => { destinationGuard(); return 128; } });
    destinationGuard(); fs.chmodSync(path.join(payload, DATABASE), 0o600);
    // The native backup API preserves the source's WAL header. Finalize only
    // this newly-created destination as a self-contained DELETE-mode database;
    // otherwise even a read-only integrity check can create undeclared sidecars.
    const snapshot = new Sqlite(path.join(payload, DATABASE), { fileMustExist: true });
    try {
      snapshot.pragma("trusted_schema = OFF");
      if (snapshot.pragma("journal_mode = DELETE", { simple: true }) !== "delete") throw Error("资料备份数据库未成为独立文件");
      const integrity = snapshot.pragma("integrity_check") as Array<{ integrity_check: string }>;
      if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw Error("资料备份数据库完整性核对失败");
    } finally { snapshot.close(); }
    const databaseHandle = await fs.promises.open(path.join(payload, DATABASE), "r+"); try { await databaseHandle.sync(); } finally { await databaseHandle.close(); }
    if (rendererRaw !== undefined) await durableJson(path.join(payload, RENDERER_RECOVERY_FILE), rendererRaw);
    for (const name of [DATABASE, MANAGED_RECOVERY_HOLD, ...(rendererRaw === undefined ? [] : [RENDERER_RECOVERY_FILE])]) entries.push({ path: name, directory: false, ...await fileHash(path.join(payload, name), control), mode: 0o600 });
    const created = new Map<string, fs.Stats>();
    const makeParents = (relativePath: string) => {
      let cursor = payload;
      for (const name of relativePath.split("/").slice(0, -1)) {
        cursor = path.join(cursor, name); if (!created.has(cursor)) { if (!nullable(cursor)) fs.mkdirSync(cursor, { mode: 0o700 }); created.set(cursor, folder(cursor)); }
        if (identity(folder(cursor)) !== identity(created.get(cursor)!)) throw Error("备份资料父目录变化");
      }
    };
    let copiedBytes = 0, copiedFiles = 0;
    for (const item of [...items].sort((a, b) => a.path < b.path ? -1 : 1)) {
      destinationGuard(); const original = path.join(source, ...item.path.split("/")), output = path.join(payload, ...item.path.split("/"));
      checkParents(source, original, sourceStat.dev); assertStamp(original, item.stat); makeParents(item.path);
      if (item.stat.isDirectory()) { fs.mkdirSync(output, { mode: 0o700 }); created.set(output, folder(output)); entries.push({ path: item.path, directory: true }); continue; }
      const content = await copyManagedFile(original, output, item.stat, control, () => {
        destinationGuard(); checkParents(source, original, sourceStat.dev); makeParents(item.path);
      });
      entries.push({ path: item.path, directory: false, ...content });
      copiedBytes += content.bytes; copiedFiles++; control.progress?.({ phase: "copy", files: copiedFiles, bytes: copiedBytes });
    }
    reader.exec("COMMIT");
    const sourceGuard = () => {
      destinationGuard();
      if (reader.pragma("data_version", { simple: true }) !== version) throw Error("备份期间数据库有其他写入，未发布不一致快照");
      for (const item of items) { const original = path.join(source, ...item.path.split("/")); checkParents(source, original, sourceStat.dev); assertStamp(original, item.stat); }
      for (const root of roots) if (!root.present && nullable(path.join(source, ...root.path.split("/")))) throw Error("备份期间出现新的资料根目录，未发布不完整快照");
      for (const item of discovered) { if (item.stat) assertStamp(item.directory, item.stat); else if (nullable(item.directory)) throw Error("备份期间出现新的引擎或Skill目录"); }
      if (identity(folder(source)) !== identity(sourceStat) || identity(ordinary(databaseFile)) !== identity(databaseStat) || JSON.stringify(sourceNames()) !== originalNames) throw Error("备份源目录或数据库身份／清单变化");
    };
    sourceGuard();
    const manifest = validateManifest({ format: FORMAT, version: rendererRaw === undefined ? 1 : 2, id, createdAt, sourceDataDir: source, scope: "managed-state-not-complete-app", activation: "review-required-no-replay", privacy: "private-local-data-not-encrypted-archive", roots, exclusions: [...(rendererRaw === undefined ? EXCLUSIONS : RECOVERY_EXCLUSIONS)], unrecognized,
      entries: entries.sort((a, b) => a.path < b.path ? -1 : 1), bytes: total(entries).bytes });
    const raw = JSON.stringify(manifest, null, 2);
    if (Buffer.byteLength(raw) > MAX_MANIFEST) throw Error("备份清单超过16MB上限，未发布");
    // Full byte verification precedes manifest publication. Post-publication
    // checks use captured stamps, not another complete read of large media.
    // Any late failure still leaves the payload held, never activated.
    const payloadStable = await verifyManagedPayload(payload, manifest, control); sourceGuard();
    const manifestFile = path.join(target, "manifest.json");
    await durableJson(manifestFile, raw);
    if (await readBounded(manifestFile, MAX_MANIFEST, control) !== raw || JSON.stringify(fs.readdirSync(target).sort()) !== JSON.stringify(["manifest.json", "payload"])) throw Error("资料备份发布后的清单或目录变化");
    payloadStable(); sourceGuard(); return summary(target, manifest, raw);
  } finally { if (reader.inTransaction) reader.exec("ROLLBACK"); reader.close(); }
}

async function readBounded(file: string, limit: number, control: ManagedBackupControl): Promise<string> {
  current(control); const stat = ordinary(file);
  if (!stat.isFile() || stat.size > limit) throw Error("资料备份清单／门禁过大或无效");
  const input = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await input.stat()) !== stamp(stat)) throw Error("读取备份清单期间身份变化");
    const buffer = Buffer.alloc(stat.size + 1); let offset = 0;
    while (offset < buffer.length) {
      current(control); const { bytesRead } = await input.read(buffer, offset, buffer.length - offset, offset); if (!bytesRead) break; offset += bytesRead;
    }
    assertStamp(file, stat); if (offset !== stat.size || stamp(await input.stat()) !== stamp(stat)) throw Error("读取备份清单期间内容变化");
    return buffer.toString("utf8", 0, offset);
  } finally { await input.close(); }
}

async function checkSnapshotDatabase(file: string, control: ManagedBackupControl): Promise<void> {
  current(control);
  const input = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const header = Buffer.alloc(100), { bytesRead } = await input.read(header, 0, header.length, 0);
    // Reject WAL headers BEFORE opening SQLite: inspecting an archive must not
    // create WAL/SHM files, even when its hashes were deliberately rewritten.
    if (bytesRead !== 100 || header.toString("binary", 0, 16) !== "SQLite format 3\u0000" || header[18] !== 1 || header[19] !== 1) throw Error("资料备份数据库不是独立的SQLite快照");
  } finally { await input.close(); }
  const snapshot = new Sqlite(file, { readonly: true, fileMustExist: true });
  try {
    snapshot.pragma("query_only = ON"); snapshot.pragma("trusted_schema = OFF");
    const integrity = snapshot.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw Error("资料备份数据库完整性核对失败");
  } finally { snapshot.close(); }
  current(control);
}

async function verifyManagedPayload(payload: string, manifest: Manifest, control: ManagedBackupControl, recoveryMetadata: Entry[] = []): Promise<() => void> {
  const payloadStat = folder(payload), observed: Item[] = [];
  const expected = new Map([...manifest.entries, ...recoveryMetadata].map(entry => [entry.path, entry]));
  const structural = new Set<string>();
  for (const entry of manifest.entries) for (let parent = path.posix.dirname(entry.path); parent !== "."; parent = path.posix.dirname(parent)) structural.add(parent);
  let found = 0, bytes = 0;
  const visit = async (relativePath: string) => {
    current(control); const file = path.join(payload, ...relativePath.split("/")); checkParents(payload, file, payloadStat.dev); const stat = ordinary(file, payloadStat.dev), entry = expected.get(relativePath);
    observed.push({ path: relativePath, stat });
    if (!entry && !(stat.isDirectory() && structural.has(relativePath))) throw Error(`资料备份包含未登记或额外文件：${relativePath}`);
    if (entry) { found++; if (entry.directory !== stat.isDirectory()) throw Error("资料备份条目类型不一致"); }
    if (stat.isDirectory()) { const dir = await fs.promises.opendir(file); try { let item: fs.Dirent | null; while ((item = await dir.read())) await visit(relativePath ? `${relativePath}/${item.name}` : item.name); } finally { await dir.close(); } assertStamp(file, stat); }
    else {
      if (!entry || entry.directory) throw Error("资料备份文件清单无效"); const content = await fileHash(file, control);
      if (content.bytes !== entry.bytes || content.sha256 !== entry.sha256) throw Error("资料备份内容哈希或大小不一致"); bytes += content.bytes;
      control.progress?.({ phase: "verify", files: found, bytes });
    }
  };
  const dir = await fs.promises.opendir(payload); try { let item: fs.Dirent | null; while ((item = await dir.read())) await visit(item.name); } finally { await dir.close(); }
  if (found !== expected.size || bytes !== manifest.bytes + total(recoveryMetadata).bytes) throw Error("资料备份存在缺失文件或大小不一致");
  const hold = holdSchema.parse(JSON.parse(await readBounded(path.join(payload, MANAGED_RECOVERY_HOLD), MAX_HOLD, control)));
  if (hold.backupId !== manifest.id || hold.createdAt !== manifest.createdAt) throw Error("资料恢复门禁与备份不一致");
  if (manifest.version === 2) parseRendererRecovery(JSON.parse(await readBounded(path.join(payload, RENDERER_RECOVERY_FILE), MAX_RENDERER_RECOVERY_BYTES, control)));
  await checkSnapshotDatabase(path.join(payload, DATABASE), control);
  const assertStable = () => {
    current(control); assertStamp(payload, payloadStat);
    // Recheck earlier files too: changing the first file while a later file is
    // being hashed must not result in a successful verification.
    for (const item of observed) { const file = path.join(payload, ...item.path.split("/")); checkParents(payload, file, payloadStat.dev); assertStamp(file, item.stat); }
  };
  assertStable(); return assertStable;
}

async function inspectVerifiedBackup(directory: string, control: ManagedBackupControl) {
  current(control); if (!path.isAbsolute(directory)) throw Error("核对资料备份需要明确的绝对路径");
  const target = path.resolve(directory), targetStat = folder(target), manifestFile = path.join(target, "manifest.json"), manifestStat = ordinary(manifestFile, targetStat.dev);
  const raw = await readBounded(manifestFile, MAX_MANIFEST, control), manifest = validateManifest(JSON.parse(raw)), payload = path.join(target, "payload");
  const payloadStat = ordinary(payload, targetStat.dev); if (!payloadStat.isDirectory()) throw Error("资料备份内容不是文件夹");
  const topGuard = () => {
    current(control); assertStamp(target, targetStat); assertStamp(manifestFile, manifestStat); assertStamp(payload, payloadStat);
    if (JSON.stringify(fs.readdirSync(target).sort()) !== JSON.stringify(["manifest.json", "payload"])) throw Error("资料备份包含额外顶层文件");
  };
  topGuard(); const payloadGuard = await verifyManagedPayload(payload, manifest, control);
  const assertStable = () => { topGuard(); payloadGuard(); }; assertStable();
  return { report: summary(target, manifest, raw), manifest, payload, guard: topGuard, assertStable };
}

/** Checks every declared byte and actual directory entry. Manifest data never
 * provides instructions, filesystem authority, credentials or job approval. */
export async function inspectManagedDataBackup(directory: string, control: ManagedBackupControl): Promise<ManagedBackupSummary> {
  return (await inspectVerifiedBackup(directory, control)).report;
}

/** Human review projection. Reads only the selected archive, never its old
 * source paths or database rows. Integrity is not authenticity or permission
 * to activate; a successful check does not prove complete recoverability. */
export async function inspectManagedDataBackupForReview(directory: string, control: ManagedBackupControl): Promise<ManagedBackupInspectionReport> {
  const verified = await inspectVerifiedBackup(directory, control);
  const coverage = (Object.keys(MANAGED_BACKUP_COVERAGE) as Array<keyof typeof MANAGED_BACKUP_COVERAGE>).map(kind => ({ kind, present: false, files: 0, directories: 0, bytes: 0 }));
  for (const entry of verified.manifest.entries) {
    const value = entry.path, within = (root: string) => value === root || value.startsWith(`${root}/`);
    const kind = value === DATABASE ? "database" : [MANAGED_RECOVERY_HOLD, RENDERER_RECOVERY_FILE].includes(value) ? "recovery"
      : ["assets", "shared-media", "portraits", "job-snapshots", "outputs"].some(within) ? "media"
      : within("ai-chat-attachments") ? "attachments"
      : within("ai-director/engine/skills") || within("ai-director/skill-versions") || /^ai-director\/skill-import-[0-9a-f-]{36}(?:\/|$)/.test(value) ? "skills"
      : within("ai-director/engine/sessions") || within("ai-director/engine/archived_sessions") || value.startsWith("ai-director/engine/") && ENGINE_FILES.test(value.slice("ai-director/engine/".length)) ? "history"
      : ["ai-director/workspace", "ai-file-history", "ai-script-runs", "ai-workbench-backups"].some(within) ? "workspace" : null;
    const group = coverage.find(item => item.kind === kind);
    if (!group) throw Error("备份含有尚未接入范围核对的资料，未当作核对通过");
    group.present = true; if (entry.directory) group.directories++; else { group.files++; group.bytes += entry.bytes; }
  }
  verified.assertStable();
  const report = verified.report;
  return { directory: report.directory, backupId: report.id, createdAt: report.createdAt, checkedAt: new Date().toISOString(), formatVersion: verified.manifest.version,
    files: report.files, directories: report.directories, bytes: report.bytes, manifestSha256: report.token, unrecognizedCount: report.unrecognized.length, coverage,
    scope: "managed-state-not-complete-app", activation: "review-required-no-replay", permitsActivation: false, encrypted: false };
}

/** Preview only, for a future human recovery host. Bind exact snapshot bytes
 * and the proposed destination, never read reference/source paths or create
 * a candidate. Verified-file means the ARCHIVE, not the destination, matches. */
async function prepareManagedBackupFileReferences(directory: string, manifestToken: string, destination: string, control: ManagedBackupControl) {
  current(control);
  if (!path.isAbsolute(destination) || !/^[a-f0-9]{64}$/.test(manifestToken)) throw Error("文件引用核对需要明确的绝对目标路径与选定清单标识");
  const verified = await inspectVerifiedBackup(directory, control);
  if (verified.report.token !== manifestToken) throw Error("文件引用备份与选定版本不一致，请重新核对");
  const target = path.resolve(destination), overlaps = (other: string) => inside(other, target) || inside(target, other);
  if (nullable(target) || overlaps(path.resolve(directory)) || path.isAbsolute(verified.manifest.sourceDataDir) && overlaps(path.resolve(verified.manifest.sourceDataDir))) throw Error("文件引用目标必须是备份和原资料目录外、尚不存在的新目录");
  const parent = path.dirname(target), parentStat = folder(parent);
  const snapshot = new Sqlite(path.join(verified.payload, DATABASE), { readonly: true, fileMustExist: true });
  try {
    snapshot.pragma("query_only = ON"); snapshot.pragma("trusted_schema = OFF");
    const result = previewManagedFileReferences(snapshot, { backupId: verified.report.id, manifestToken, sourceDataDir: verified.manifest.sourceDataDir, destination: target, entries: verified.manifest.entries }, () => current(control));
    verified.assertStable();
    if (identity(folder(parent)) !== identity(parentStat) || nullable(target)) throw Error("文件引用目标在核对期间变化，请重新核对");
    return { preview: result, verified };
  } finally { snapshot.close(); }
}

export async function previewManagedBackupFileReferences(directory: string, manifestToken: string, destination: string, control: ManagedBackupControl): Promise<ManagedFileReferencePreview> {
  return (await prepareManagedBackupFileReferences(directory, manifestToken, destination, control)).preview;
}

/** Read-only prerequisite for future recovery. The current connection is
 * explicitly supplied by its host, never discovered from archive paths. No
 * profile constructor, permission restoration, database merge or job dispatch.
 * A comparison remains held even when every known receipt is identical. */
export async function compareManagedBackupReceipts(directory: string, manifestToken: string, currentDatabase: Sqlite.Database, control: ManagedBackupControl): Promise<ManagedReceiptComparison & { backupId: string; manifestToken: string; checkedAt: string }> {
  current(control);
  if (!/^[a-f0-9]{64}$/.test(manifestToken) || !currentDatabase.open || currentDatabase.inTransaction) throw Error("回执核对需要已选清单标识与空闲的现用数据库");
  const revision = managedReceiptDatabaseRevision(currentDatabase), verified = await inspectVerifiedBackup(directory, control);
  if (verified.report.token !== manifestToken) throw Error("备份清单与选定版本不一致，请重新核对");
  const stable = () => {
    current(control);
    if (managedReceiptDatabaseRevision(currentDatabase) !== revision) throw Error("现用数据库在回执核对期间变化，请重新核对");
  };
  stable(); verified.assertStable();
  const snapshot = new Sqlite(path.join(verified.payload, DATABASE), { readonly: true, fileMustExist: true });
  try {
    snapshot.pragma("query_only = ON"); snapshot.pragma("trusted_schema = OFF");
    const comparison = compareManagedReceiptDatabases(snapshot, currentDatabase, () => current(control));
    stable(); verified.assertStable();
    return { ...comparison, backupId: verified.report.id, manifestToken, checkedAt: new Date().toISOString() };
  } finally { snapshot.close(); }
}

/** Read-only preview for future explicit missing-parent preservation. Does not
 * grant filesystem access, expose private rows, create a candidate or activate. */
export async function compareManagedBackupReceiptParents(directory: string, manifestToken: string, currentDatabase: Sqlite.Database, control: ManagedBackupControl): Promise<ManagedReceiptParentPreview & { backupId: string; manifestToken: string; backupLedgerToken: string; currentLedgerToken: string }> {
  current(control);
  if (!/^[a-f0-9]{64}$/.test(manifestToken) || !currentDatabase.open || currentDatabase.inTransaction) throw Error("关联核对需要已选清单标识与空闲现用数据库");
  const revision = managedReceiptDatabaseRevision(currentDatabase), verified = await inspectVerifiedBackup(directory, control);
  if (verified.report.token !== manifestToken) throw Error("备份清单与选定版本不一致，请重新核对");
  const stable = () => { current(control); if (managedReceiptDatabaseRevision(currentDatabase) !== revision) throw Error("现用数据库在关联对象核对期间变化，请重新核对"); };
  const snapshot = new Sqlite(path.join(verified.payload, DATABASE), { readonly: true, fileMustExist: true });
  try {
    snapshot.pragma("query_only = ON"); snapshot.pragma("trusted_schema = OFF");
    const receipts = compareManagedReceiptDatabases(snapshot, currentDatabase, stable);
    const { report } = prepareManagedReceiptParents(snapshot, currentDatabase, stable);
    stable(); verified.assertStable();
    return { ...report, backupId: verified.report.id, manifestToken, backupLedgerToken: receipts.backupLedgerToken, currentLedgerToken: receipts.currentLedgerToken };
  } finally { snapshot.close(); }
}

/** Only stages bytes into a new, held directory. It never activates data,
 * overwrites a live profile, renews permissions, decrypts credentials or starts
 * an engine/job. The token binds the caller's selected, inspected manifest; it
 * is an integrity identifier, not proof of authenticity or user approval. */
export async function stageManagedDataRecovery(directory: string, destination: string, manifestToken: string, control: ManagedBackupControl): Promise<ManagedRecoveryStageSummary> {
  current(control);
  if (!path.isAbsolute(directory) || !path.isAbsolute(destination) || !/^[a-f0-9]{64}$/.test(manifestToken)) throw Error("恢复需要明确的绝对路径与已核对的清单标识");
  const verified = await inspectVerifiedBackup(directory, control);
  if (verified.report.token !== manifestToken) throw Error("备份清单与选定版本不一致，请重新核对");
  return stageVerifiedManagedDataRecovery(verified, destination, manifestToken, control);
}

/** INTERNAL future human recovery host only. Copy a selected single snapshot
 * to a NEW held directory, then relocate the owned engine's rollout index.
 * Never open the old source paths, start the engine, renew grants, merge paid
 * receipts or activate a candidate. Not a full/automatic restore entry point. */
export async function stageManagedDataRecoveryWithReboundEngine(directory: string, destination: string, manifestToken: string, control: ManagedBackupControl): Promise<ManagedRecoveryEngineSummary> {
  current(control);
  if (!path.isAbsolute(directory) || !path.isAbsolute(destination) || !/^[a-f0-9]{64}$/.test(manifestToken)) throw Error("引擎恢复需要明确位置与选定清单");
  const verified = await inspectVerifiedBackup(directory, control);
  if (verified.report.token !== manifestToken) throw Error("备份清单与选定版本不一致，请重新核对");
  const staged = await stageVerifiedManagedDataRecovery(verified, destination, manifestToken, control), target = staged.directory;
  const targetStat = folder(target), parentStat = folder(path.dirname(target)), holdStat = ordinary(path.join(target, MANAGED_RECOVERY_HOLD));
  const stageStat = ordinary(path.join(target, RECOVERY_RECORD)), metadata: Entry[] = [];
  const guard = () => {
    current(control); verified.guard();
    if (identity(folder(target)) !== identity(targetStat) || identity(folder(path.dirname(target))) !== identity(parentStat)) throw Error("引擎恢复目标位置变化，继续禁止启用");
    assertStamp(path.join(target, MANAGED_RECOVERY_HOLD), holdStat); assertStamp(path.join(target, RECOVERY_RECORD), stageStat);
  };
  const addMetadata = async (name: string, raw?: string, write = true) => {
    guard(); if (raw !== undefined && write) await durableJson(path.join(target, name), raw);
    if (raw !== undefined && await readBounded(path.join(target, name), MAX_MANIFEST, control) !== raw) throw Error("引擎恢复核对记录变化，继续禁止启用");
    const content = await fileHash(path.join(target, name), control);
    if (raw !== undefined && (content.bytes !== Buffer.byteLength(raw) || content.sha256 !== createHash("sha256").update(raw).digest("hex"))) throw Error("引擎恢复核对记录内容变化，继续禁止启用");
    metadata.push({ path: name, directory: false, ...content, mode: 0o600 });
  };
  const stageRaw = await readBounded(path.join(target, RECOVERY_RECORD), MAX_MANIFEST, control);
  const { stagedAt, ...stageFields } = JSON.parse(stageRaw);
  if (typeof stagedAt !== "string" || !Number.isFinite(Date.parse(stagedAt)) || JSON.stringify(stageFields) !== JSON.stringify({ format: "xinying-managed-recovery-stage", version: 1, ...staged })) throw Error("引擎恢复暂存记录与选定副本不一致，继续禁止启用");
  await addMetadata(RECOVERY_RECORD, stageRaw, false);
  const intent = JSON.stringify({ format: "xinying-managed-engine-rebind-intent", version: 1, backupId: staged.backupId, manifestToken,
    sourceDataDir: verified.manifest.sourceDataDir, destination: target, policy: "owned-engine-rollout-index-only", permitsActivation: false });
  await addMetadata("managed-recovery-engine-intent.json", intent);
  const initialGuard = await verifyManagedPayload(target, verified.manifest, control, metadata);
  verified.assertStable(); guard(); initialGuard();
  const engineRecovery = rebindManagedEngineRollouts(target, verified.manifest.sourceDataDir, verified.manifest.entries, guard);
  const changed = new Map<string, Entry>();
  for (const database of engineRecovery.databases) {
    guard(); await checkSnapshotDatabase(path.join(target, database.path), control);
    changed.set(database.path, { path: database.path, directory: false, ...await fileHash(path.join(target, database.path), control), mode: ordinary(path.join(target, database.path)).mode & 0o777 });
  }
  const removed = new Set(engineRecovery.removedWalPaths);
  const entries = verified.manifest.entries.filter(entry => !removed.has(entry.path)).map(entry => changed.get(entry.path) ?? entry);
  const manifest = validateManifest({ ...verified.manifest, roots: verified.manifest.roots.map(root => removed.has(root.path) ? { ...root, present: false } : root), entries, bytes: total(entries).bytes });
  const completion = JSON.stringify({ format: "xinying-managed-engine-rebind", version: 1, backupId: staged.backupId, manifestToken,
    intentSha256: createHash("sha256").update(intent).digest("hex"), engineRecovery,
    payloadEntriesSha256: createHash("sha256").update(JSON.stringify(entries)).digest("hex"), updatedDatabaseEntries: [...changed.values()],
    activation: "review-required-no-replay", permitsActivation: false });
  if (Buffer.byteLength(completion) > MAX_MANIFEST) throw Error("引擎恢复核对记录超限，继续禁止启用");
  const transformed = await verifyManagedPayload(target, manifest, control, metadata);
  verified.assertStable(); guard(); transformed();
  await addMetadata("managed-recovery-engine.json", completion);
  const finalGuard = await verifyManagedPayload(target, manifest, control, metadata);
  guard(); verified.assertStable(); finalGuard();
  return { ...staged, ...total(entries), engineRecovery, permitsActivation: false };
}

async function stageVerifiedManagedDataRecovery(verified: Awaited<ReturnType<typeof inspectVerifiedBackup>>, destination: string, manifestToken: string, control: ManagedBackupControl): Promise<ManagedRecoveryStageSummary> {
  current(control);
  if (!path.isAbsolute(destination) || verified.report.token !== manifestToken) throw Error("恢复目标或选定清单无效");
  const target = path.resolve(destination), targetParent = path.dirname(target), parentStat = folder(targetParent);
  const overlaps = (other: string) => inside(other, target) || inside(target, other);
  if (nullable(target) || overlaps(verified.report.directory) || path.isAbsolute(verified.manifest.sourceDataDir) && overlaps(path.resolve(verified.manifest.sourceDataDir))) throw Error("恢复目标必须是备份和原资料目录外、尚不存在的新目录，不能合并或覆盖");
  const capacity = await fs.promises.statfs(targetParent, { bigint: true });
  if (capacity.bavail * capacity.bsize < BigInt(verified.report.bytes) + 64n * 1024n * 1024n) throw Error("恢复目标磁盘空间不足");
  verified.assertStable(); if (identity(folder(targetParent)) !== identity(parentStat)) throw Error("恢复目标父目录已变化");
  fs.mkdirSync(target, { mode: 0o700 }); const targetStat = folder(target), created = new Map<string, fs.Stats>();
  let held: fs.Stats | undefined;
  const guard = () => {
    current(control); verified.guard();
    if (identity(folder(targetParent)) !== identity(parentStat) || identity(folder(target)) !== identity(targetStat)) throw Error("恢复目标身份变化");
    if (held) assertStamp(path.join(target, MANAGED_RECOVERY_HOLD), held);
  };
  const makeParents = (relativePath: string) => {
    let cursor = target;
    for (const name of relativePath.split("/").slice(0, -1)) {
      cursor = path.join(cursor, name);
      if (!created.has(cursor)) { if (!nullable(cursor)) fs.mkdirSync(cursor, { mode: 0o700 }); created.set(cursor, folder(cursor)); }
      if (identity(folder(cursor)) !== identity(created.get(cursor)!)) throw Error("恢复资料父目录已变化");
    }
  };
  const copy = async (entry: Entry) => {
    guard(); const original = path.join(verified.payload, ...entry.path.split("/")), output = path.join(target, ...entry.path.split("/"));
    checkParents(verified.payload, original, folder(verified.payload).dev); const stat = ordinary(original); makeParents(entry.path);
    if (entry.directory) { if (!stat.isDirectory()) throw Error("恢复原件类型变化"); fs.mkdirSync(output, { mode: 0o700 }); created.set(output, folder(output)); return; }
    if (!stat.isFile()) throw Error("恢复原件类型变化");
    const content = await copyManagedFile(original, output, stat, control, () => { guard(); checkParents(verified.payload, original, stat.dev); makeParents(entry.path); }, entry.mode);
    if (content.bytes !== entry.bytes || content.sha256 !== entry.sha256) throw Error("恢复原件与核对清单不一致");
  };
  // A durable hold exists before the first database byte is copied. Failed or
  // cancelled staging remains held, without a completed recovery record.
  await copy(verified.manifest.entries.find(entry => entry.path === MANAGED_RECOVERY_HOLD)!);
  held = ordinary(path.join(target, MANAGED_RECOVERY_HOLD));
  let copiedFiles = 1, copiedBytes = held.size;
  for (const entry of verified.manifest.entries.filter(entry => entry.path !== MANAGED_RECOVERY_HOLD).sort((a, b) => a.path < b.path ? -1 : 1)) {
    await copy(entry);
    if (!entry.directory) { copiedFiles++; copiedBytes += entry.bytes; control.progress?.({ phase: "copy", files: copiedFiles, bytes: copiedBytes }); }
  }
  await verifyManagedPayload(target, verified.manifest, control); verified.assertStable(); guard();
  const result: ManagedRecoveryStageSummary = { directory: target, backupId: verified.report.id, manifestToken, ...total(verified.manifest.entries), scope: "managed-state-not-complete-app", activation: "review-required-no-replay" };
  const recordFile = path.join(target, RECOVERY_RECORD), record = JSON.stringify({ format: "xinying-managed-recovery-stage", version: 1, stagedAt: new Date().toISOString(), ...result }, null, 2);
  await durableJson(recordFile, record); const recordStat = ordinary(recordFile);
  // Do not let a following preservation/rebinding phase adopt an altered
  // staging record as its baseline merely because it can hash those bytes.
  if (await readBounded(recordFile, MAX_MANIFEST, control) !== record) throw Error("恢复暂存记录在完成前变化，继续禁止启用");
  const finalPayloadGuard = await verifyManagedPayload(target, verified.manifest, control, [{ path: RECOVERY_RECORD, directory: false,
    bytes: Buffer.byteLength(record), sha256: createHash("sha256").update(record).digest("hex"), mode: recordStat.mode & 0o777 }]);
  guard(); verified.assertStable(); assertStamp(recordFile, recordStat); finalPayloadGuard(); return result;
}

/** INTERNAL, future human recovery host only. Rebind selected CURRENT local
 * asset paths in a new single-snapshot candidate. Never edit paid snapshots,
 * grants, drafts, engine history, either archive, or any existing profile.
 * Does not merge newer live receipts or make a complete/activatable restore. */
export async function stageManagedDataRecoveryWithReboundFiles(directory: string, destination: string, manifestToken: string,
  selection: ManagedFileRebindSelection, control: ManagedBackupControl): Promise<ManagedRecoveryFileRebindSummary> {
  const { preview, verified } = await prepareManagedBackupFileReferences(directory, manifestToken, destination, control);
  return stageVerifiedManagedFileRebind(verified, preview, destination, manifestToken, selection, control);
}

async function stageVerifiedManagedFileRebind(verified: Awaited<ReturnType<typeof inspectVerifiedBackup>>, preview: ManagedFileReferencePreview,
  destination: string, manifestToken: string, selection: ManagedFileRebindSelection, control: ManagedBackupControl, sourceEvidence?: string): Promise<ManagedRecoveryFileRebindSummary> {
  selectManagedFileRebindReferences(preview, selection); // All stale/invalid selections fail BEFORE mkdir.
  if (sourceEvidence && Buffer.byteLength(sourceEvidence) > MAX_MANIFEST) throw Error("混合候选来源核对资料超限，未创建恢复区");
  const staged = await stageVerifiedManagedDataRecovery(verified, destination, manifestToken, control), target = staged.directory;
  const targetStat = folder(target), parentStat = folder(path.dirname(target)), holdStat = ordinary(path.join(target, MANAGED_RECOVERY_HOLD));
  const databaseFile = path.join(target, DATABASE), originalDatabase = ordinary(databaseFile);
  const metadataNames = [RECOVERY_RECORD], metadataStats = [{ name: RECOVERY_RECORD, stat: ordinary(path.join(target, RECOVERY_RECORD)) }];
  let finalDatabaseStat: fs.Stats | undefined;
  const guard = () => {
    current(control); verified.guard();
    if (identity(folder(target)) !== identity(targetStat) || identity(folder(path.dirname(target))) !== identity(parentStat)
      || identity(ordinary(databaseFile, targetStat.dev)) !== identity(originalDatabase)) throw Error("路径重绑定候选位置或数据库身份变化，继续禁止启用");
    assertStamp(path.join(target, MANAGED_RECOVERY_HOLD), holdStat);
    for (const item of metadataStats) assertStamp(path.join(target, item.name), item.stat);
    if (finalDatabaseStat) {
      assertStamp(databaseFile, finalDatabaseStat);
      if (["-wal", "-shm", "-journal"].some(suffix => nullable(`${databaseFile}${suffix}`))) throw Error("路径重绑定出现未核对数据库附加文件，继续禁止启用");
    }
  };
  let sourceEvidenceSha256: string | undefined;
  if (sourceEvidence) {
    const name = "managed-recovery-source-originals.json";
    verified.assertStable(); guard(); await durableJson(path.join(target, name), sourceEvidence);
    metadataNames.push(name); metadataStats.push({ name, stat: ordinary(path.join(target, name)) });
    if (await readBounded(path.join(target, name), MAX_MANIFEST, control) !== sourceEvidence) throw Error("混合候选来源核对资料变化，继续禁止启用");
    sourceEvidenceSha256 = createHash("sha256").update(sourceEvidence).digest("hex");
  }
  const intentName = "managed-recovery-file-rebind-intent.json", completionName = "managed-recovery-file-rebind.json";
  const intent = JSON.stringify({ format: "xinying-managed-file-rebind-intent", version: 1, manifestToken, backupId: staged.backupId,
    previewToken: selection.previewToken, referenceTokens: selection.referenceTokens, policy: "explicit-selected-local-paths-only", activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  if (Buffer.byteLength(intent) > MAX_MANIFEST) throw Error("路径重绑定选择记录超限，恢复区继续待核对");
  verified.assertStable(); guard(); await durableJson(path.join(target, intentName), intent);
  metadataNames.push(intentName); metadataStats.push({ name: intentName, stat: ordinary(path.join(target, intentName)) });
  if (await readBounded(path.join(target, intentName), MAX_MANIFEST, control) !== intent) throw Error("路径重绑定意图记录变化，继续禁止启用");
  const metadata = async (): Promise<Entry[]> => {
    const entries: Entry[] = [];
    for (const name of metadataNames) { guard(); entries.push({ path: name, directory: false, ...await fileHash(path.join(target, name), control), mode: 0o600 }); }
    return entries;
  };
  const initialPayloadGuard = await verifyManagedPayload(target, verified.manifest, control, await metadata());
  verified.assertStable(); initialPayloadGuard(); guard();
  let source: Sqlite.Database | undefined, candidate: Sqlite.Database | undefined, rebound: ManagedFileRebindResult;
  try {
    source = new Sqlite(path.join(verified.payload, DATABASE), { readonly: true, fileMustExist: true });
    source.pragma("query_only = ON"); source.pragma("trusted_schema = OFF");
    candidate = new Sqlite(databaseFile, { fileMustExist: true });
    candidate.pragma("trusted_schema = OFF"); candidate.pragma("foreign_keys = ON"); candidate.pragma("synchronous = FULL");
    if (candidate.pragma("journal_mode", { simple: true }) !== "delete") throw Error("路径重绑定需要独立数据库快照");
    // Pure SQL walks keep cancellation/idle and database-revision checks on
    // every row. Filesystem evidence is checked at phase boundaries instead
    // of realpath/stat-ing both archives and all metadata for every cell.
    // No source path is opened or followed inside the bounded SQL writer.
    guard();
    rebound = rebindManagedDatabaseFileReferences(candidate, source, preview, selection, () => current(control));
    guard();
    if (candidate.pragma("integrity_check", { simple: true }) !== "ok") throw Error("路径重绑定后数据库完整性核对失败，继续禁止启用");
    guard();
  } finally { candidate?.close(); source?.close(); }
  guard(); const databaseStat = ordinary(databaseFile), content = await fileHash(databaseFile, control);
  assertStamp(databaseFile, databaseStat); finalDatabaseStat = databaseStat;
  const entries = verified.manifest.entries.map(entry => entry.path === DATABASE && !entry.directory ? { ...entry, bytes: content.bytes, sha256: content.sha256 } : entry);
  const manifest = validateManifest({ ...verified.manifest, entries, bytes: total(entries).bytes });
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_MANIFEST) throw Error("路径重绑定后的核对清单超限，继续禁止启用");
  const firstMetadata = await metadata(), payloadGuard = await verifyManagedPayload(target, manifest, control, firstMetadata);
  verified.assertStable(); payloadGuard(); guard();
  const stageMetadata = firstMetadata.find(entry => entry.path === RECOVERY_RECORD);
  if (!stageMetadata || stageMetadata.directory) throw Error("路径重绑定缺少恢复暂存记录");
  const completion = JSON.stringify({ format: "xinying-managed-file-rebind", version: 1, backupId: staged.backupId, manifestToken,
    intentSha256: createHash("sha256").update(intent).digest("hex"), stagingSha256: stageMetadata.sha256,
    ...(sourceEvidenceSha256 ? { sourceEvidenceSha256 } : {}),
    payloadEntriesSha256: createHash("sha256").update(JSON.stringify(entries)).digest("hex"), database: content, fileRebind: rebound,
    activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  if (Buffer.byteLength(completion) > MAX_MANIFEST) throw Error("路径重绑定完成记录超限，继续禁止启用");
  await durableJson(path.join(target, completionName), completion);
  metadataNames.push(completionName); metadataStats.push({ name: completionName, stat: ordinary(path.join(target, completionName)) });
  if (await readBounded(path.join(target, completionName), MAX_MANIFEST, control) !== completion) throw Error("路径重绑定完成记录变化，继续禁止启用");
  const finalPayloadGuard = await verifyManagedPayload(target, manifest, control, await metadata());
  verified.assertStable(); finalPayloadGuard(); guard();
  return { ...staged, bytes: staged.bytes - originalDatabase.size + content.bytes, databaseBytes: content.bytes, databaseSha256: content.sha256,
    fileRebind: rebound, permitsActivation: false };
}

/** A future HUMAN recovery host must obtain explicit approval for this policy.
 * No UI/IPC/CLI/model exposes it yet. Writes only a newly created held copy;
 * original backup, live database, grants and engine state are never activated.
 * Caller-supplied tokens are integrity bindings, not authentication/approval. */
export async function stageManagedDataRecoveryWithCurrentReceipts(directory: string, destination: string, manifestToken: string, currentDatabase: Sqlite.Database,
  selection: ManagedReceiptMergeSelection, control: ManagedBackupControl): Promise<ManagedRecoveryReceiptStageSummary> {
  current(control);
  if (!path.isAbsolute(directory) || !path.isAbsolute(destination) || !/^[a-f0-9]{64}$/.test(manifestToken)) throw Error("恢复需要明确的绝对路径与已核对的清单标识");
  if (!path.isAbsolute(currentDatabase.name) || !currentDatabase.open || currentDatabase.inTransaction) throw Error("回执保全需要宿主明确提供的独立空闲现用数据库");
  const currentRoot = path.dirname(path.resolve(currentDatabase.name)), target = path.resolve(destination);
  if (inside(currentRoot, target) || inside(target, currentRoot)) throw Error("回执保全目标必须在现用资料目录之外，不能覆盖或合并现用资料");
  const revision = managedReceiptDatabaseRevision(currentDatabase);
  const stable = () => { current(control); if (managedReceiptDatabaseRevision(currentDatabase) !== revision) throw Error("现用数据库在回执保全期间变化，请重新核对"); };
  const guarded: ManagedBackupControl = { ...control, assertIdle: stable };
  const verified = await inspectVerifiedBackup(directory, guarded);
  if (verified.report.token !== manifestToken) throw Error("备份清单与选定版本不一致，请重新核对");
  let comparison: ManagedReceiptComparison;
  const snapshot = new Sqlite(path.join(verified.payload, DATABASE), { readonly: true, fileMustExist: true });
  try {
    snapshot.pragma("query_only = ON"); snapshot.pragma("trusted_schema = OFF");
    comparison = compareManagedReceiptDatabases(snapshot, currentDatabase, stable);
    if (selection.parentToken !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(selection.parentToken) || prepareManagedReceiptParents(snapshot, currentDatabase, stable).report.token !== selection.parentToken) throw Error("恢复关联对象与选定版本不一致，请重新预览；未创建恢复区");
    }
  } finally { snapshot.close(); }
  stable(); verified.assertStable();
  if (comparison.backupLedgerToken !== selection.backupLedgerToken || comparison.currentLedgerToken !== selection.currentLedgerToken) throw Error("回执版本与选定核对结果不一致，请重新核对；未创建恢复区");
  const staged = await stageManagedDataRecovery(directory, destination, manifestToken, guarded);
  const targetStat = folder(target), parentStat = folder(path.dirname(target)), hold = path.join(target, MANAGED_RECOVERY_HOLD), holdStat = ordinary(hold), file = path.join(target, DATABASE), original = ordinary(file);
  const intentFile = path.join(target, "managed-recovery-receipts-intent.json"), recordFile = path.join(target, "managed-recovery-receipts.json");
  let intentStat: fs.Stats | undefined, recordStat: fs.Stats | undefined, finalDatabaseStat: fs.Stats | undefined;
  const guard = () => {
    stable(); verified.assertStable();
    if (identity(folder(path.dirname(target))) !== identity(parentStat) || identity(folder(target)) !== identity(targetStat) || identity(ordinary(file, original.dev)) !== identity(original)) throw Error("恢复副本在回执保全期间身份变化");
    assertStamp(hold, holdStat);
    if (intentStat) assertStamp(intentFile, intentStat);
    if (recordStat) assertStamp(recordFile, recordStat);
    if (finalDatabaseStat) {
      assertStamp(file, finalDatabaseStat);
      if (["-wal", "-shm", "-journal"].some(suffix => nullable(`${file}${suffix}`))) throw Error("恢复副本出现未核对的数据库附加文件，继续禁止启动");
    }
  };
  guard();
  const intent = JSON.stringify({ format: "xinying-managed-receipt-preservation-intent", version: 1, backupId: staged.backupId, manifestToken,
    ...selection, policy: "explicit-current-overlap-keep-backup-only", createdAt: new Date().toISOString(), activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  await durableJson(intentFile, intent);
  intentStat = ordinary(intentFile, targetStat.dev);
  if (await readBounded(intentFile, MAX_HOLD, guarded) !== intent) throw Error("恢复副本回执保全意图变化，继续禁止启动");
  guard();
  let merged: ManagedReceiptMergeResult;
  let candidate: Sqlite.Database | undefined;
  try {
    candidate = new Sqlite(file, { fileMustExist: true });
    candidate.pragma("trusted_schema = OFF"); candidate.pragma("foreign_keys = ON");
    if (candidate.pragma("journal_mode", { simple: true }) !== "delete") throw Error("恢复副本不是独立快照，未保全回执");
    merged = overlayManagedReceiptDatabases(candidate, currentDatabase, selection, guard);
    if (candidate.pragma("integrity_check", { simple: true }) !== "ok") throw Error("恢复副本回执保全后完整性检查失败");
    guard();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && /^SQLITE_/.test(String(error.code))) throw Error("恢复副本数据库无法完整保全回执，继续禁止启动；未重放任务");
    throw error;
  } finally { candidate?.close(); }
  guard();
  const databaseBeforeHash = ordinary(file, original.dev), content = await fileHash(file, guarded);
  assertStamp(file, databaseBeforeHash); finalDatabaseStat = databaseBeforeHash; guard();
  const record = JSON.stringify({ format: "xinying-managed-receipt-preservation", version: 1, backupId: staged.backupId, manifestToken,
    intentSha256: createHash("sha256").update(intent).digest("hex"), policy: merged.policy, completedAt: new Date().toISOString(),
    before: { backupLedgerToken: merged.before.backupLedgerToken, currentLedgerToken: merged.before.currentLedgerToken, counts: merged.before.counts },
    after: { backupLedgerToken: merged.after.backupLedgerToken, currentLedgerToken: merged.after.currentLedgerToken, counts: merged.after.counts },
    copied: merged.copied, removedObsoleteLinks: merged.removedObsoleteLinks, database: { bytes: content.bytes, sha256: content.sha256 },
    ...(merged.parentPreservation ? { parentPreservation: { scope: merged.parentPreservation.scope, policy: merged.parentPreservation.policy,
      token: merged.parentPreservation.token, records: merged.parentPreservation.records, inspectedBytes: merged.parentPreservation.inspectedBytes,
      requiresFileReconciliation: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, permitsActivation: false } } : {}),
    activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  await durableJson(recordFile, record);
  recordStat = ordinary(recordFile, targetStat.dev);
  if (await readBounded(recordFile, 64 * 1024, guarded) !== record) throw Error("恢复副本回执保全完成记录变化，继续禁止启动");
  guard();
  // A completion file is evidence, never a shortcut around the hold. Future
  // activation must reverify it, dependencies, paths, grants and server state.
  return { ...staged, bytes: staged.bytes - original.size + content.bytes, permitsActivation: false,
    databaseSha256: content.sha256, databaseBytes: content.bytes, receiptMerge: merged };
}

async function prepareManagedOriginals(directory: string, manifestToken: string, currentDirectory: string, currentManifestToken: string, control: ManagedBackupControl) {
  current(control);
  if (![manifestToken, currentManifestToken].every(token => /^[a-f0-9]{64}$/.test(token))) throw Error("原件核对需要两份选定的快照标识");
  const backup = await inspectVerifiedBackup(directory, control), recent = await inspectVerifiedBackup(currentDirectory, control);
  if (backup.report.token !== manifestToken || recent.report.token !== currentManifestToken) throw Error("原件快照与选定版本不一致，请重新核对");
  const included = (entry: Entry) => ORIGINAL_ROOTS.some(root => entry.path === root || entry.path.startsWith(`${root}/`));
  const originals = backup.manifest.entries.filter(included), currentOriginals = recent.manifest.entries.filter(included);
  const before = new Map(originals.map(entry => [portableKey(entry.path), entry])), after = new Map(currentOriginals.map(entry => [portableKey(entry.path), entry]));
  const additions: Entry[] = [], conflicts: ManagedOriginalsPreview["conflicts"] = []; let unchanged = 0;
  for (const entry of currentOriginals) {
    const prior = before.get(portableKey(entry.path));
    if (!prior) { additions.push(entry); continue; }
    const kind = prior.path !== entry.path ? "portable-path" : prior.directory !== entry.directory ? "type"
      : !prior.directory && !entry.directory && (prior.bytes !== entry.bytes || prior.sha256 !== entry.sha256 || prior.mode !== entry.mode) ? "contents" : null;
    if (kind) conflicts.push({ path: prior.path, currentPath: entry.path, kind }); else unchanged++;
  }
  additions.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  conflicts.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const counts = total(additions);
  if (backup.manifest.entries.length + additions.length > MAX_ENTRIES || backup.manifest.bytes + counts.bytes > MAX_BYTES) throw Error("补入原件后超过完整恢复候选的数量或大小上限，未截断处理");
  const policy = "add-missing-no-overwrite" as const;
  const report: ManagedOriginalsPreview = { scope: "additive-managed-originals-not-complete-restore", policy, backupId: backup.report.id, currentBackupId: recent.report.id,
    manifestToken, currentManifestToken, token: createHash("sha256").update(JSON.stringify({ policy, manifestToken, currentManifestToken, additions, conflicts })).digest("hex"),
    additions, conflicts, ...counts, unchanged, backupOnly: originals.filter(entry => !after.has(portableKey(entry.path))).length,
    excludedCurrentEntries: recent.manifest.entries.filter(entry => !included(entry) && ![DATABASE, MANAGED_RECOVERY_HOLD, RENDERER_RECOVERY_FILE].includes(entry.path)).length,
    requiresFileReconciliation: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true,
    activation: "review-required-no-replay", permitsActivation: false };
  const assertStable = () => { current(control); backup.assertStable(); recent.assertStable(); };
  assertStable(); return { backup, recent, report, assertStable };
}

/** Read-only diff of explicitly selected, fully verified archives. Relative
 * names are shown for human reconciliation; no raw bytes or external paths.
 * Missing engine/Skill/workspace files are NOT ordinary original additions. */
export async function compareManagedBackupOriginals(directory: string, manifestToken: string, currentDirectory: string, currentManifestToken: string, control: ManagedBackupControl): Promise<ManagedOriginalsPreview> {
  return (await prepareManagedOriginals(directory, manifestToken, currentDirectory, currentManifestToken, control)).report;
}

/** An explicit keep-both proposal, never a winner chosen by timestamps. A
 * conflicting directory moves with its entire current subtree, so case/type
 * differences cannot strand children beneath a file or a portable alias.
 * Only archive-relative mappings are returned; database paths stay exact. */
function planManagedOriginalConflicts(prepared: Awaited<ReturnType<typeof prepareManagedOriginals>>, control: ManagedBackupControl): ManagedOriginalConflictResolution {
  const { backup, recent, report } = prepared;
  if (!report.conflicts.length) throw Error("原件没有需要保留双版本的冲突，未创建恢复区");
  const before = new Map(backup.manifest.entries.map(entry => [portableKey(entry.path), entry]));
  const currentPaths = new Set(recent.manifest.entries.map(entry => portableKey(entry.path)));
  const conflicts = new Set(report.conflicts.map(conflict => conflict.currentPath));
  const additions = new Map<string, Entry>(), copies: ManagedOriginalConflictResolution["copies"] = [];
  const reserved = new Set<string>(); let relocatedEntries = 0;
  const add = (entry: Entry) => {
    current(control);
    if (!safeRelative(entry.path) || privateName(entry.path)) throw Error("保留双版本后的路径超限或无效，未创建恢复区");
    const prior = before.get(portableKey(entry.path)), planned = additions.get(portableKey(entry.path));
    if (prior || planned && (planned.path !== entry.path || !planned.directory || !entry.directory)) throw Error("双版本目标存在路径冲突，未覆盖或创建恢复区");
    if (!planned) additions.set(portableKey(entry.path), entry);
  };
  const parents = (name: string) => {
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/"), prior = before.get(portableKey(parent)), planned = additions.get(portableKey(parent));
      if (prior) { if (prior.path !== parent || !prior.directory) throw Error("双版本目标父目录冲突，未创建恢复区"); }
      else if (planned) { if (planned.path !== parent || !planned.directory) throw Error("双版本目标父目录冲突，未创建恢复区"); }
      else add({ path: parent, directory: true });
    }
  };
  for (const entry of recent.manifest.entries) {
    current(control);
    const parts = entry.path.split("/"), root = parts[0];
    if (!(ORIGINAL_ROOTS as readonly string[]).includes(root)) continue;
    const relocate = parts.some((_, index) => conflicts.has(parts.slice(0, index + 1).join("/")));
    if (!relocate && before.has(portableKey(entry.path))) continue;
    let destinationPath = entry.path;
    if (relocate) {
      const prefix = `${root}/recovered-${recent.report.id}`;
      if (!reserved.has(prefix)) {
        if (!before.get(portableKey(root))?.directory || before.has(portableKey(prefix)) || currentPaths.has(portableKey(prefix))) throw Error("保留双版本的专用目录已存在或根目录类型冲突，未覆盖或创建恢复区");
        reserved.add(prefix);
      }
      if (parts.length < 2) throw Error("托管原件根目录类型不支持双版本搬移，未创建恢复区");
      destinationPath = `${prefix}/${parts.slice(1).join("/")}`; relocatedEntries++;
    }
    parents(destinationPath); add({ ...entry, path: destinationPath });
    copies.push({ sourcePath: entry.path, destinationPath });
  }
  const entries = [...additions.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0), counts = total(entries);
  if (backup.manifest.entries.length + entries.length > MAX_ENTRIES || backup.manifest.bytes + counts.bytes > MAX_BYTES) throw Error("保留双版本后超过完整恢复候选的数量或大小上限，未截断处理");
  const policy = "keep-backup-path-relocate-current-conflicts" as const;
  const content = { policy, originalsToken: report.token, manifestToken: report.manifestToken, currentManifestToken: report.currentManifestToken, additions: entries, copies };
  const raw = JSON.stringify(content);
  if (Buffer.byteLength(raw) > MAX_MANIFEST) throw Error("保留双版本的映射清单超限，未截断或创建恢复区");
  prepared.assertStable();
  return { scope: "explicit-keep-both-originals-not-complete-restore", ...content, token: createHash("sha256").update(raw).digest("hex"), ...counts, relocatedEntries,
    requiresFileReconciliation: true, requiresReceiptReview: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true,
    activation: "review-required-no-replay", permitsActivation: false };
}

/** INTERNAL, read-only. The token is a frozen proposal identifier, not consent.
 * No candidate, live-file lookup, database rewrite or permission activation. */
export async function previewManagedOriginalConflictResolution(directory: string, manifestToken: string, currentDirectory: string, currentManifestToken: string,
  control: ManagedBackupControl): Promise<ManagedOriginalConflictResolution> {
  return planManagedOriginalConflicts(await prepareManagedOriginals(directory, manifestToken, currentDirectory, currentManifestToken, control), control);
}

/** INTERNAL, future human recovery host only. Adds missing owned originals
 * from a second immutable snapshot, never from paths supplied in database
 * rows. Does not overwrite either archive, activate grants, reconcile engine
 * sessions or expose a renderer/CLI/model restoration capability. */
export async function stageManagedDataRecoveryWithCurrentOriginals(directory: string, destination: string, manifestToken: string, currentDirectory: string, currentManifestToken: string,
  selection: ManagedOriginalsSelection, control: ManagedBackupControl): Promise<ManagedRecoveryOriginalsStageSummary> {
  const prepared = await prepareManagedOriginals(directory, manifestToken, currentDirectory, currentManifestToken, control);
  const { backup, recent, report } = prepared;
  if (!/^[a-f0-9]{64}$/.test(selection.originalsToken) || report.token !== selection.originalsToken) throw Error("原件与选定核对标识不一致，请重新预览；未创建恢复区");
  let resolution: ManagedOriginalConflictResolution | undefined;
  if (selection.conflictResolutionToken !== undefined) {
    resolution = planManagedOriginalConflicts(prepared, control);
    if (!/^[a-f0-9]{64}$/.test(selection.conflictResolutionToken) || resolution.token !== selection.conflictResolutionToken) throw Error("双版本映射与选定标识不一致，请重新预览；未创建恢复区");
  } else if (report.conflicts.length) throw Error("原件存在同名内容、类型或跨平台路径冲突，需要人工核对；未覆盖或创建恢复区");
  const additions = resolution?.additions ?? report.additions, counts = total(additions);
  const copySources = new Map(resolution?.copies.map(item => [item.destinationPath, item.sourcePath]) ?? report.additions.map(entry => [entry.path, entry.path]));
  if (!path.isAbsolute(destination)) throw Error("补入原件需要明确的绝对恢复路径");
  const target = path.resolve(destination), recentRoot = path.resolve(currentDirectory);
  if (inside(recentRoot, target) || inside(target, recentRoot)) throw Error("原件恢复目标必须在当前快照之外，不能合并或覆盖");
  if (path.isAbsolute(recent.manifest.sourceDataDir) && (inside(path.resolve(recent.manifest.sourceDataDir), target) || inside(target, path.resolve(recent.manifest.sourceDataDir)))) throw Error("原件恢复目标必须在当前快照的原资料目录之外，不能合并或覆盖");
  const capacity = await fs.promises.statfs(path.dirname(target), { bigint: true });
  if (capacity.bavail * capacity.bsize < BigInt(backup.manifest.bytes + counts.bytes) + 64n * 1024n * 1024n) throw Error("恢复目标磁盘空间不足以保全新增原件");
  // The delegated receipt stage already verifies its archive and database.
  // Do not recursively rescan both complete file inventories on every nested
  // SQLite guard. Revalidate both inventories at each append boundary below;
  // any late mutation leaves the entire candidate held, never successful.
  const guarded = control;
  const sourceDatabase = new Sqlite(path.join(recent.payload, DATABASE), { readonly: true, fileMustExist: true });
  let staged: ManagedRecoveryReceiptStageSummary;
  try {
    sourceDatabase.pragma("query_only = ON"); sourceDatabase.pragma("trusted_schema = OFF");
    staged = await stageManagedDataRecoveryWithCurrentReceipts(directory, target, manifestToken, sourceDatabase, selection, guarded);
  } finally { sourceDatabase.close(); }
  const targetStat = folder(target), parentStat = folder(path.dirname(target)), holdStat = ordinary(path.join(target, MANAGED_RECOVERY_HOLD));
  const databaseStat = ordinary(path.join(target, DATABASE));
  const metadataNames = [RECOVERY_RECORD, "managed-recovery-receipts-intent.json", "managed-recovery-receipts.json"];
  const metadataStats = metadataNames.map(name => ({ name, stat: ordinary(path.join(target, name)) }));
  const created = new Map<string, fs.Stats>();
  const guard = () => {
    current(control); backup.guard(); recent.guard();
    if (identity(folder(target)) !== identity(targetStat) || identity(folder(path.dirname(target))) !== identity(parentStat)) throw Error("原件恢复候选目录身份变化");
    assertStamp(path.join(target, MANAGED_RECOVERY_HOLD), holdStat); assertStamp(path.join(target, DATABASE), databaseStat);
    for (const item of metadataStats) assertStamp(path.join(target, item.name), item.stat);
  };
  const outputParents = (output: string) => {
    checkParents(target, output, targetStat.dev);
    let cursor = target;
    for (const part of path.relative(target, path.dirname(output)).split(path.sep).filter(Boolean)) {
      cursor = path.join(cursor, part); const expected = created.get(cursor);
      if (expected && identity(folder(cursor)) !== identity(expected)) throw Error("原件恢复父目录身份变化");
    }
  };
  const intentName = "managed-recovery-originals-intent.json", completionName = "managed-recovery-originals.json";
  const intent = JSON.stringify({ format: "xinying-managed-originals-intent", version: resolution ? 2 : 1, manifestToken, currentManifestToken, originalsToken: report.token,
    ...(resolution ? { conflictResolutionToken: resolution.token } : {}), policy: resolution?.policy ?? report.policy, activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  prepared.assertStable(); guard(); await durableJson(path.join(target, intentName), intent);
  metadataNames.push(intentName); metadataStats.push({ name: intentName, stat: ordinary(path.join(target, intentName)) });
  let mappingsSha256: string | undefined;
  if (resolution) {
    const mappingName = "managed-recovery-original-mappings.json";
    const mapping = JSON.stringify({ format: "xinying-managed-original-mappings", version: 1, conflictResolution: resolution, permitsActivation: false });
    if (Buffer.byteLength(mapping) > MAX_MANIFEST) throw Error("双版本映射完成资料超限，恢复区继续待核对");
    guard(); await durableJson(path.join(target, mappingName), mapping);
    metadataNames.push(mappingName); metadataStats.push({ name: mappingName, stat: ordinary(path.join(target, mappingName)) });
    if (await readBounded(path.join(target, mappingName), MAX_MANIFEST, guarded) !== mapping) throw Error("双版本映射资料变化，恢复区继续待核对");
    mappingsSha256 = createHash("sha256").update(mapping).digest("hex");
  }
  let files = 0, bytes = 0;
  for (const entry of additions) {
    guard(); const sourcePath = copySources.get(entry.path), output = path.join(target, ...entry.path.split("/"));
    outputParents(output);
    if (nullable(output)) throw Error("补入原件的目标已出现，未覆盖");
    if (entry.directory) { fs.mkdirSync(output, { mode: 0o700 }); created.set(output, folder(output)); continue; }
    if (!sourcePath) throw Error("补入原件缺少选定快照来源，恢复区继续待核对");
    const original = path.join(recent.payload, ...sourcePath.split("/")); checkParents(recent.payload, original, folder(recent.payload).dev);
    const content = await copyManagedFile(original, output, ordinary(original), guarded, () => { guard(); outputParents(output); }, entry.mode);
    if (content.bytes !== entry.bytes || content.sha256 !== entry.sha256) throw Error("补入原件与选定快照内容不一致");
    files++; bytes += content.bytes; control.progress?.({ phase: "copy", files, bytes });
  }
  prepared.assertStable(); guard();
  const entries: Entry[] = [...backup.manifest.entries.map(entry => entry.path === DATABASE && !entry.directory
    ? { ...entry, bytes: staged.databaseBytes, sha256: staged.databaseSha256 } : entry), ...additions];
  const manifest = validateManifest({ ...backup.manifest, roots: backup.manifest.roots.map(root => (ORIGINAL_ROOTS as readonly string[]).includes(root.path)
    ? { ...root, present: root.present || additions.some(entry => entry.path === root.path) } : root), entries, bytes: total(entries).bytes });
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_MANIFEST) throw Error("补入原件后的清单超限，恢复区继续待核对");
  const metadata = async (): Promise<Entry[]> => {
    const result: Entry[] = [];
    for (const name of metadataNames) { guard(); result.push({ path: name, directory: false, ...await fileHash(path.join(target, name), guarded), mode: 0o600 }); }
    return result;
  };
  const firstMetadata = await metadata();
  const initialPayloadGuard = await verifyManagedPayload(target, manifest, guarded, firstMetadata);
  prepared.assertStable(); initialPayloadGuard(); guard();
  const receiptsMetadata = firstMetadata.find(entry => entry.path === "managed-recovery-receipts.json");
  const stageMetadata = firstMetadata.find(entry => entry.path === RECOVERY_RECORD);
  if (!receiptsMetadata || receiptsMetadata.directory || !stageMetadata || stageMetadata.directory) throw Error("原件恢复缺少已核对的回执完成记录或暂存记录");
  const completion = JSON.stringify({ format: "xinying-managed-originals-preservation", version: resolution ? 2 : 1, manifestToken, currentManifestToken, originalsToken: report.token,
    intentSha256: createHash("sha256").update(intent).digest("hex"), receiptsSha256: receiptsMetadata.sha256,
    stagingSha256: stageMetadata.sha256,
    payloadEntriesSha256: createHash("sha256").update(JSON.stringify(entries)).digest("hex"), database: { bytes: staged.databaseBytes, sha256: staged.databaseSha256 },
    ...(resolution ? { conflictResolutionToken: resolution.token, mappingsSha256 } : {}),
    policy: resolution?.policy ?? report.policy, ...counts, excludedCurrentEntries: report.excludedCurrentEntries,
    requiresFileReconciliation: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true,
    activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  await durableJson(path.join(target, completionName), completion);
  metadataNames.push(completionName); metadataStats.push({ name: completionName, stat: ordinary(path.join(target, completionName)) });
  if (await readBounded(path.join(target, completionName), 64 * 1024, guarded) !== completion) throw Error("原件恢复完成记录变化，继续禁止启用");
  const finalPayloadGuard = await verifyManagedPayload(target, manifest, guarded, await metadata());
  prepared.assertStable(); finalPayloadGuard(); guard();
  return { ...staged, candidateToken: createHash("sha256").update(completion).digest("hex"),
    files: staged.files + counts.files, directories: staged.directories + counts.directories, bytes: staged.bytes + counts.bytes, originals: report,
    ...(resolution ? { conflictResolution: resolution } : {}) };
}

/** Reconstruct a mixed candidate from its two explicitly selected archives
 * and the exact completion token returned by its creation. File names or a
 * plausible completion JSON alone are not accepted as provenance. */
async function prepareManagedMixedRecoveryReferences(input: ManagedMixedRecoveryReferenceInput, control: ManagedBackupControl) {
  current(control);
  if (!path.isAbsolute(input.candidateDirectory) || !path.isAbsolute(input.destination) || !/^[a-f0-9]{64}$/.test(input.candidateToken)) throw Error("混合引用核对需要选定候选标识与明确的绝对路径");
  const prepared = await prepareManagedOriginals(input.directory, input.manifestToken, input.currentDirectory, input.currentManifestToken, control);
  const { backup, recent, report } = prepared, candidate = path.resolve(input.candidateDirectory), destination = path.resolve(input.destination);
  const overlaps = (a: string, b: string) => inside(a, b) || inside(b, a);
  for (const other of [candidate, path.resolve(input.directory), path.resolve(input.currentDirectory), backup.manifest.sourceDataDir, recent.manifest.sourceDataDir]) {
    if (path.isAbsolute(other) && overlaps(destination, path.resolve(other))) throw Error("混合引用目标必须是候选、归档及原资料目录之外的新目录");
  }
  if (nullable(destination)) throw Error("混合引用目标必须是尚不存在的新目录，不能覆盖或合并");
  const parentStat = folder(path.dirname(destination)), candidateStat = folder(candidate), metadataStats: Item[] = [], rawMetadata = new Map<string, string>();
  const read = async (name: string, limit = MAX_MANIFEST) => {
    current(control); const file = path.join(candidate, name), stat = ordinary(file, candidateStat.dev);
    const raw = await readBounded(file, limit, control); assertStamp(file, stat); metadataStats.push({ path: name, stat }); rawMetadata.set(name, raw); return raw;
  };
  const digest = (value: string) => createHash("sha256").update(value).digest("hex"), completionName = "managed-recovery-originals.json";
  const completionRaw = await read(completionName, 64 * 1024);
  if (digest(completionRaw) !== input.candidateToken) throw Error("混合候选完成记录与选定标识不一致，未创建恢复区");
  const hash = z.string().regex(/^[a-f0-9]{64}$/), count = z.number().int().nonnegative().safe();
  const completion = z.object({ format: z.literal("xinying-managed-originals-preservation"), version: z.union([z.literal(1), z.literal(2)]),
    manifestToken: hash, currentManifestToken: hash, originalsToken: hash, intentSha256: hash, receiptsSha256: hash, stagingSha256: hash, payloadEntriesSha256: hash,
    database: z.object({ bytes: count.positive().max(MAX_BYTES), sha256: hash }).strict(), conflictResolutionToken: hash.optional(), mappingsSha256: hash.optional(),
    policy: z.enum(["add-missing-no-overwrite", "keep-backup-path-relocate-current-conflicts"]), files: count, directories: count, bytes: count, excludedCurrentEntries: count,
    requiresFileReconciliation: z.literal(true), requiresPermissionRevalidation: z.literal(true), requiresPlatformRevalidation: z.literal(true), requiresEngineReconciliation: z.literal(true),
    activation: z.literal("review-required-no-replay"), permitsActivation: z.literal(false) }).strict().parse(JSON.parse(completionRaw));
  if (completion.manifestToken !== input.manifestToken || completion.currentManifestToken !== input.currentManifestToken || completion.originalsToken !== report.token) throw Error("混合候选来源与选定归档不一致，未改写路径");
  const resolution = completion.conflictResolutionToken ? planManagedOriginalConflicts(prepared, control) : undefined;
  const additions = resolution?.additions ?? report.additions, counts = total(additions);
  if (completion.policy !== (resolution?.policy ?? report.policy) || completion.version !== (resolution ? 2 : 1)
    || resolution && resolution.token !== completion.conflictResolutionToken || !resolution && (report.conflicts.length || completion.mappingsSha256)
    || completion.files !== counts.files || completion.directories !== counts.directories || completion.bytes !== counts.bytes || completion.excludedCurrentEntries !== report.excludedCurrentEntries) throw Error("混合候选原件方案与归档不一致，未改写路径");
  const expectedIntent = JSON.stringify({ format: "xinying-managed-originals-intent", version: resolution ? 2 : 1,
    manifestToken: input.manifestToken, currentManifestToken: input.currentManifestToken, originalsToken: report.token,
    ...(resolution ? { conflictResolutionToken: resolution.token } : {}), policy: resolution?.policy ?? report.policy, activation: "review-required-no-replay", permitsActivation: false }, null, 2);
  const originalIntent = await read("managed-recovery-originals-intent.json");
  if (originalIntent !== expectedIntent || digest(originalIntent) !== completion.intentSha256) throw Error("混合候选原件意图不一致，未改写路径");
  const receiptsRaw = await read("managed-recovery-receipts.json", 64 * 1024), receipts = JSON.parse(receiptsRaw);
  const receiptIntent = await read("managed-recovery-receipts-intent.json", MAX_HOLD), stageRaw = await read(RECOVERY_RECORD);
  const stage = JSON.parse(stageRaw);
  if (digest(receiptsRaw) !== completion.receiptsSha256 || receipts.format !== "xinying-managed-receipt-preservation" || receipts.version !== 1
    || receipts.manifestToken !== input.manifestToken || receipts.backupId !== backup.report.id || receipts.intentSha256 !== digest(receiptIntent)
    || receipts.database?.sha256 !== completion.database.sha256 || receipts.database?.bytes !== completion.database.bytes || receipts.permitsActivation !== false
    || digest(stageRaw) !== completion.stagingSha256 || stage.format !== "xinying-managed-recovery-stage" || stage.version !== 1
    || stage.manifestToken !== input.manifestToken || stage.backupId !== backup.report.id || stage.directory !== candidate || stage.activation !== "review-required-no-replay") throw Error("混合候选回执或暂存证据不一致，未改写路径");
  if (resolution) {
    const mapping = await read("managed-recovery-original-mappings.json");
    if (mapping !== JSON.stringify({ format: "xinying-managed-original-mappings", version: 1, conflictResolution: resolution, permitsActivation: false })
      || digest(mapping) !== completion.mappingsSha256) throw Error("混合候选双版本映射不一致，未改写路径");
  }
  const entries: Entry[] = [...backup.manifest.entries.map(entry => entry.path === DATABASE && !entry.directory ? { ...entry, ...completion.database } : entry), ...additions];
  if (digest(JSON.stringify(entries)) !== completion.payloadEntriesSha256) throw Error("混合候选原件清单不一致，未改写路径");
  const manifest = validateManifest({ ...backup.manifest, entries, bytes: total(entries).bytes, roots: backup.manifest.roots.map(root => (ORIGINAL_ROOTS as readonly string[]).includes(root.path)
    ? { ...root, present: root.present || additions.some(entry => entry.path === root.path) } : root) });
  const metadata: Entry[] = [...rawMetadata].map(([name, raw]) => ({ path: name, directory: false, bytes: Buffer.byteLength(raw), sha256: digest(raw), mode: 0o600 }));
  const payloadGuard = await verifyManagedPayload(candidate, manifest, control, metadata);
  const guard = () => {
    current(control); backup.guard(); recent.guard(); assertStamp(candidate, candidateStat);
    for (const item of metadataStats) assertStamp(path.join(candidate, item.path), item.stat);
    if (nullable(destination) || identity(folder(path.dirname(destination))) !== identity(parentStat)) throw Error("混合引用目标在核对期间变化，未改写路径");
  };
  // Once copying begins the destination legitimately exists. The immutable
  // source guard must not treat creation of the NEW target as a source write.
  const sourceGuard = () => { current(control); backup.guard(); recent.guard(); assertStamp(candidate, candidateStat); for (const item of metadataStats) assertStamp(path.join(candidate, item.path), item.stat); };
  const assertStable = () => { sourceGuard(); prepared.assertStable(); payloadGuard(); };
  guard(); assertStable();
  const source = new Sqlite(path.join(candidate, DATABASE), { readonly: true, fileMustExist: true });
  let preview: ManagedMixedFileReferencePreview;
  try {
    source.pragma("query_only = ON"); source.pragma("trusted_schema = OFF");
    preview = previewManagedMixedFileReferences(source, { candidateToken: input.candidateToken, destination,
      backup: { backupId: backup.report.id, manifestToken: input.manifestToken, sourceDataDir: backup.manifest.sourceDataDir, entries: backup.manifest.entries },
      current: { backupId: recent.report.id, manifestToken: input.currentManifestToken, sourceDataDir: recent.manifest.sourceDataDir, entries: recent.manifest.entries },
      currentMappings: resolution?.copies ?? report.additions.map(entry => ({ sourcePath: entry.path, destinationPath: entry.path })) }, () => current(control));
  } finally { source.close(); }
  guard(); assertStable();
  const verified = { report: { ...summary(candidate, manifest, completionRaw), token: input.candidateToken }, manifest, payload: candidate, guard: sourceGuard, assertStable };
  return { preview, verified, rawMetadata };
}

/** INTERNAL human recovery host only: read-only alternatives from the actual
 * held mixed database, not row numbers borrowed from either source archive. */
export async function previewManagedMixedRecoveryFileReferences(input: ManagedMixedRecoveryReferenceInput, control: ManagedBackupControl): Promise<ManagedMixedFileReferencePreview> {
  return (await prepareManagedMixedRecoveryReferences(input, control)).preview;
}

/** Copy the verified held candidate into ANOTHER new held directory and
 * rebind explicitly selected current scalar paths only. Never mutate the
 * selected mixed source, archives, historical paid references or grants. */
export async function stageManagedMixedRecoveryWithReboundFiles(input: ManagedMixedRecoveryReferenceInput, selection: ManagedFileRebindSelection,
  control: ManagedBackupControl): Promise<ManagedRecoveryFileRebindSummary> {
  const { preview, verified, rawMetadata } = await prepareManagedMixedRecoveryReferences(input, control);
  const selected = selectManagedFileRebindReferences(preview, selection);
  const sourceEvidence = JSON.stringify({ format: "xinying-managed-mixed-source-evidence", version: 1, sourceCandidateToken: input.candidateToken,
    manifestToken: input.manifestToken, currentManifestToken: input.currentManifestToken, previewToken: preview.token, selectedReferences: selected,
    metadata: [...rawMetadata].map(([name, raw]) => ({ name, raw })), activation: "review-required-no-replay", permitsActivation: false });
  return stageVerifiedManagedFileRebind(verified, preview, input.destination, input.candidateToken, selection, control, sourceEvidence);
}
