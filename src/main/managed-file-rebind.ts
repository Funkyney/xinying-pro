import { createHash } from "node:crypto";
import type Sqlite from "better-sqlite3";
import { MANAGED_FILE_REFERENCE_LIMITS, type ManagedFileReference, type ManagedFileReferencePreview } from "./managed-file-references";
import { managedReceiptDatabaseRevision } from "./managed-receipt-comparison";

export interface ManagedFileRebindSelection { previewToken: string; referenceTokens: string[] }
export interface ManagedFileRebindResult {
  scope: "selected-local-asset-paths-not-complete-restore"; policy: "explicit-selected-local-paths-only";
  previewToken: string; selected: number; unchangedReferences: number;
  beforeRowsSha256: string; afterRowsSha256: string; schemaSha256: string;
  changes: Array<{ source: string; ordinal: string; field: string; selectionToken: string; relativePath: string }>;
  otherDatabaseValuesPreserved: true;
  requiresFileReconciliation: true; requiresReceiptReview: true; requiresPermissionRevalidation: true; requiresPlatformRevalidation: true; requiresEngineReconciliation: true;
  permitsActivation: false; activation: "review-required-no-replay";
}
const MUTABLE: Record<string, string> = { shared_media_assets: "file_path", reference_assets: "file_path", portrait_assets: "file_path", platform_results: "output_path" };
const invalid = () => Error("文件重绑定结构或选择不支持，未启用恢复区或重放任务");
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = (table: string, ordinal: string, field: string) => JSON.stringify([table, ordinal, field]);

/** Selection tokens bind the recomputed preview, not user permission. Only a
 * future human host may call this after obtaining explicit selection/approval. */
export function selectManagedFileRebindReferences(preview: ManagedFileReferencePreview, selection: ManagedFileRebindSelection): ManagedFileReference[] {
  if (!/^[a-f0-9]{64}$/.test(selection.previewToken) || preview.token !== selection.previewToken || !Array.isArray(selection.referenceTokens)
    || !selection.referenceTokens.length || selection.referenceTokens.length > MANAGED_FILE_REFERENCE_LIMITS.records
    || new Set(selection.referenceTokens).size !== selection.referenceTokens.length) throw invalid();
  const available = new Map(preview.references.map(reference => [reference.selectionToken, reference]));
  const selected = selection.referenceTokens.map(token => {
    const reference = typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? available.get(token) : undefined;
    if (!reference || reference.disposition !== "local-asset-rebind-review" || reference.status !== "verified-file" || !reference.relativePath || !reference.proposedPath
      || !Object.hasOwn(MUTABLE, reference.source) || MUTABLE[reference.source] !== reference.field || !/^-?\d+$/.test(reference.ordinal)) throw invalid();
    return reference;
  });
  // Mixed snapshots may offer two independently verified versions of the
  // same stored path. Choosing both is ambiguous, even with distinct tokens.
  if (new Set(selected.map(reference => key(reference.source, reference.ordinal, reference.field))).size !== selected.length) throw invalid();
  return selected;
}

type Cell = string | number | bigint | Buffer | null;
interface Table { name: string; columns: string[] }
interface Layout { tables: Table[]; schemaSha256: string }
function layout(database: Sqlite.Database, check: () => void): Layout {
  check();
  const databases = database.prepare("PRAGMA database_list").all() as Array<{ name: string }>;
  if (databases.some(item => item.name !== "main")) throw invalid();
  const schema = database.prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name").all() as Array<{ type: string; name: string; tbl_name: string; sql: string | null }>;
  if (schema.length > 10_000 || schema.some(item => item.type === "trigger")) throw invalid();
  const tables: Table[] = [];
  for (const item of schema.filter(item => item.type === "table")) {
    check();
    if (!/^CREATE\s+TABLE\s/i.test(item.sql ?? "")) throw invalid();
    const descriptor = database.prepare("SELECT wr FROM pragma_table_list WHERE schema = 'main' AND name = ?").get(item.name) as { wr: number } | undefined;
    const columns = database.prepare(`PRAGMA main.table_xinfo(${quote(item.name)})`).all() as Array<{ name: string; hidden: number }>;
    if (descriptor?.wr !== 0 || !columns.length || columns.length > 100 || columns.some(column => column.hidden !== 0 || ["rowid", "_rowid_", "oid"].includes(column.name.toLowerCase()))) throw invalid();
    const foreign = database.prepare(`PRAGMA main.foreign_key_list(${quote(item.name)})`).all() as Array<{ table: string; to: string | null }>;
    // A path column must never cascade into a receipt or another table.
    if (foreign.some(reference => Object.hasOwn(MUTABLE, reference.table.toLowerCase()) && reference.to?.toLowerCase() === MUTABLE[reference.table.toLowerCase()])) throw invalid();
    tables.push({ name: item.name, columns: columns.map(column => column.name) });
  }
  return { tables, schemaSha256: hash(schema) };
}
function cell(value: Cell): unknown {
  if (value === null) return ["null"];
  if (Buffer.isBuffer(value)) return ["blob", value.toString("base64")];
  return [typeof value, typeof value === "number" && Object.is(value, -0) ? "-0" : String(value)];
}
/** Hash all ordinary stored values, including unknown normal tables and
 * encrypted settings, locally without returning them. Expected substitutions
 * are applied in memory to the SOURCE only; historical JSON stays exact. */
function rowsDigest(database: Sqlite.Database, schema: Layout, substitutions: Map<string, string>, check: () => void): string {
  const digest = createHash("sha256"); let records = 0, bytes = 0, substitutionsFound = 0;
  for (const table of schema.tables) {
    check(); const names = table.columns.map(quote), length = names.map(name => `COALESCE(length(CAST(${name} AS BLOB)),0)`).join("+");
    digest.update(JSON.stringify([table.name, table.columns]));
    const sizes = database.prepare(`SELECT rowid AS ordinal, ${length} AS bytes FROM main.${quote(table.name)} ORDER BY rowid`).safeIntegers(true);
    const read = database.prepare(`SELECT ${names.join(",")} FROM main.${quote(table.name)} WHERE rowid = ?`).safeIntegers(true);
    for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
      check();
      if (++records > MANAGED_FILE_REFERENCE_LIMITS.records || size.bytes < 0n || size.bytes > BigInt(MANAGED_FILE_REFERENCE_LIMITS.recordBytes)
        || size.bytes > BigInt(MANAGED_FILE_REFERENCE_LIMITS.totalBytes - bytes)) throw Error("完整数据库路径保全核对超过数量或大小上限，未截断或允许恢复");
      bytes += Number(size.bytes); const row = read.get(size.ordinal) as Record<string, Cell> | undefined; if (!row) throw invalid();
      const ordinal = size.ordinal.toString();
      const values = table.columns.map(column => {
        const replacement = substitutions.get(key(table.name, ordinal, column));
        if (replacement !== undefined) { substitutionsFound++; return cell(replacement); }
        return cell(row[column]);
      });
      digest.update(JSON.stringify([ordinal, values]));
    }
  }
  if (substitutionsFound !== substitutions.size) throw invalid();
  check(); return digest.digest("hex");
}

/** INTERNAL: host must pass a NEW fully verified held copy plus its immutable
 * source, never a live profile. This writer has no filesystem, permission,
 * engine or dispatch capability. It updates only four explicit scalar fields. */
export function rebindManagedDatabaseFileReferences(candidate: Sqlite.Database, source: Sqlite.Database, preview: ManagedFileReferencePreview,
  selection: ManagedFileRebindSelection, check: () => void): ManagedFileRebindResult {
  try { return rebind(candidate, source, preview, selection, check); }
  catch (error) {
    if (error && typeof error === "object" && "code" in error && /^SQLITE_/.test(String(error.code))) throw Error("文件重绑定数据库核对失败，副本继续禁止启用；没有重放任务");
    throw error;
  }
}
function rebind(candidate: Sqlite.Database, source: Sqlite.Database, preview: ManagedFileReferencePreview,
  selection: ManagedFileRebindSelection, check: () => void): ManagedFileRebindResult {
  check();
  if (candidate === source || !candidate.open || !source.open || candidate.inTransaction || source.inTransaction || candidate.readonly
    || candidate.name !== ":memory:" && candidate.name === source.name || candidate.pragma("foreign_keys", { simple: true }) !== 1) throw invalid();
  const selected = selectManagedFileRebindReferences(preview, selection), sourceRevision = managedReceiptDatabaseRevision(source);
  const initialCandidateRevision = JSON.parse(managedReceiptDatabaseRevision(candidate)) as number[]; let writes = 0;
  const stable = () => {
    check();
    if (managedReceiptDatabaseRevision(source) !== sourceRevision) throw Error("来源数据库在路径重绑定期间变化，未允许恢复");
    const expected = [...initialCandidateRevision]; expected[2] += writes;
    if (managedReceiptDatabaseRevision(candidate) !== JSON.stringify(expected)) throw Error("恢复数据库在路径重绑定期间发生额外变化，未允许恢复");
  };
  const sourceLayout = layout(source, stable), candidateLayout = layout(candidate, stable);
  if (sourceLayout.schemaSha256 !== candidateLayout.schemaSha256) throw invalid();
  const beforeRowsSha256 = rowsDigest(source, sourceLayout, new Map(), stable);
  if (rowsDigest(candidate, candidateLayout, new Map(), stable) !== beforeRowsSha256) throw Error("恢复数据库与选定快照不一致，未重绑定路径");
  const substitutions = new Map(selected.map(reference => [key(reference.source, reference.ordinal, reference.field), reference.proposedPath!]));
  if (substitutions.size !== selected.length) throw invalid();
  const expectedRowsSha256 = rowsDigest(source, sourceLayout, substitutions, stable);
  candidate.transaction(() => {
    for (const reference of selected) {
      stable(); const table = quote(reference.source), column = quote(MUTABLE[reference.source]);
      const old = candidate.prepare(`SELECT ${column} AS path FROM main.${table} WHERE rowid = ?`).get(BigInt(reference.ordinal)) as { path: string } | undefined;
      if (!old || hash(old.path) !== reference.storedPathSha256) throw invalid();
      const result = candidate.prepare(`UPDATE main.${table} SET ${column} = ? WHERE rowid = ? AND ${column} = ?`).run(reference.proposedPath, BigInt(reference.ordinal), old.path);
      if (result.changes !== 1) throw invalid(); writes++; stable();
    }
    if (rowsDigest(candidate, candidateLayout, new Map(), stable) !== expectedRowsSha256 || layout(candidate, stable).schemaSha256 !== sourceLayout.schemaSha256) throw Error("路径重绑定改变了其他数据库资料，事务已回滚");
    if (candidate.prepare("PRAGMA main.foreign_key_check").get()) throw Error("路径重绑定关联核对失败，事务已回滚");
    stable();
  }).immediate();
  stable();
  if (rowsDigest(candidate, candidateLayout, new Map(), stable) !== expectedRowsSha256 || rowsDigest(source, sourceLayout, new Map(), stable) !== beforeRowsSha256) throw Error("路径重绑定完成后资料变化，副本仍禁止启用");
  return { scope: "selected-local-asset-paths-not-complete-restore", policy: "explicit-selected-local-paths-only", previewToken: preview.token,
    selected: selected.length, unchangedReferences: new Set(preview.references.map(reference => key(reference.source, reference.ordinal, reference.field))).size - selected.length,
    beforeRowsSha256, afterRowsSha256: expectedRowsSha256, schemaSha256: sourceLayout.schemaSha256,
    changes: selected.map(reference => ({ source: reference.source, ordinal: reference.ordinal, field: reference.field, selectionToken: reference.selectionToken, relativePath: reference.relativePath! })),
    otherDatabaseValuesPreserved: true, requiresFileReconciliation: true, requiresReceiptReview: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true,
    permitsActivation: false, activation: "review-required-no-replay" };
}
