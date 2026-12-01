import { createHash } from "node:crypto";
import type Sqlite from "better-sqlite3";
import { managedReceiptDatabaseRevision, MANAGED_RECEIPT_LIMITS } from "./managed-receipt-comparison";

const definitions = {
  projects: ["id"], portrait_assets: ["id"], platform_portraits: ["id"], shared_media_assets: ["id"], reference_assets: ["id"],
  ai_conversations: ["id"], ai_messages: ["id"], ai_generation_plans: ["conversation_id"], ai_generation_plan_backups: ["id"],
  studio_handoffs: ["project_id", "sequence"], platform_results: ["id"], job_events: ["id"],
} as const;
type Table = keyof typeof definitions;
type Cell = string | number | Buffer | null;
type Row = Record<string, Cell>;
interface LocatedRow { row: Row; ordinal: bigint }
interface Entry extends LocatedRow { table: Table; columns: string[]; key: Cell[]; fingerprint: string }
export interface ManagedReceiptParentPreview {
  scope: "missing-receipt-parents-not-complete-restore";
  policy: "preserve-missing-current-records";
  token: string; records: number; inspectedBytes: number;
  additions: Array<{ table: Table; key: Array<string | number>; fingerprint: string }>;
  requiresFileReconciliation: true; requiresPermissionRevalidation: true; requiresPlatformRevalidation: true;
  activation: "review-required-no-replay"; permitsActivation: false;
}
export interface PreparedReceiptParents {
  report: ManagedReceiptParentPreview;
  beforeReceipts(): void; afterReceipts(): void; verify(): void;
}
const quote = (name: string) => { if (!/^[a-z][a-z0-9_]{0,79}$/.test(name)) throw Error("恢复关联表结构不支持，未保全"); return `"${name}"`; };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const invalid = () => Error("恢复关联对象缺失、身份冲突或结构不一致，未允许启用或续跑");
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)) throw invalid(); return value; }
function json(value: Cell): Record<string, unknown> {
  try { const parsed: unknown = JSON.parse(String(value)); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>; } catch { /* No private JSON in errors. */ }
  throw invalid();
}
function conversation(row: Row) {
  const data = json(row.data_json);
  if (data.id !== row.id || typeof data.createdAt !== "string" || !Number.isFinite(Date.parse(data.createdAt))
    || !Object.hasOwn(data, "projectId") || !Object.hasOwn(data, "engineThreadId")) throw invalid();
  if (data.projectId !== null) id(data.projectId);
  if (data.engineThreadId !== null) id(data.engineThreadId);
  return data;
}

/** INTERNAL: returns safe evidence and transaction-bound closures, not raw rows.
 * Does not read files, credentials, model state or any unknown table. A future
 * human host must separately approve the exact token. Nothing activates data. */
export function prepareManagedReceiptParents(staged: Sqlite.Database, current: Sqlite.Database, check: () => void): PreparedReceiptParents {
  try { return prepare(staged, current, check); }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError || error && typeof error === "object" && "code" in error && /^SQLITE_/.test(String(error.code))) throw invalid();
    throw error;
  }
}
function prepare(staged: Sqlite.Database, current: Sqlite.Database, check: () => void): PreparedReceiptParents {
  check();
  if (staged === current || staged.name !== ":memory:" && staged.name === current.name || !staged.open || !current.open || staged.inTransaction || current.inTransaction) throw invalid();
  const sourceRevision = managedReceiptDatabaseRevision(current), targetRevision = managedReceiptDatabaseRevision(staged);
  const stableSource = () => { check(); if (managedReceiptDatabaseRevision(current) !== sourceRevision) throw Error("现用数据库在关联对象核对期间变化，请重新核对"); };
  const stable = () => { stableSource(); if (managedReceiptDatabaseRevision(staged) !== targetRevision) throw Error("恢复副本在关联对象核对期间变化，请重新核对"); };
  const schemas = new Map<string, string[]>(), schemaEvidence = new Map<string, string>();
  const additions = new Map<string, Entry>(), observed = new Map<string, { before: string | null; current: string; beforeOrdinal: string | null; currentOrdinal: string }>();
  const rootEvidence: Array<[string, string, string]> = [];
  const loaded = new Map<string, Row>(), queue: Array<() => void> = [], currentJobs = new Set<string>();
  let records = 0, bytes = 0;
  const count = (size: number) => {
    if (++records > MANAGED_RECEIPT_LIMITS.records || !Number.isSafeInteger(size) || size < 0 || size > MANAGED_RECEIPT_LIMITS.recordBytes || size > MANAGED_RECEIPT_LIMITS.totalBytes - bytes) throw Error("恢复关联记录超过数量或大小限制，未截断或保全");
    bytes += size;
  };
  const schema = (name: string, optional = false): string[] | undefined => {
    if (schemas.has(name)) return schemas.get(name)!;
    const read = (db: Sqlite.Database) => db.prepare("SELECT type,sql FROM sqlite_schema WHERE name = ? COLLATE NOCASE").get(name) as { type: string; sql: string } | undefined;
    const a = read(staged), b = read(current);
    if (!a && !b && optional) return undefined;
    if (a?.type !== "table" || b?.type !== "table" || !/^CREATE\s+TABLE\s/i.test(a.sql) || a.sql !== b.sql || /WITHOUT\s+ROWID/i.test(a.sql)) throw invalid();
    const columns = current.prepare(`PRAGMA table_xinfo(${quote(name)})`).all() as Array<{ name: string; hidden: number; pk: number }>;
    if (!columns.length || columns.length > 100 || columns.some(column => column.hidden !== 0) || JSON.stringify(columns) !== JSON.stringify(staged.prepare(`PRAGMA table_xinfo(${quote(name)})`).all())) throw invalid();
    columns.forEach(column => quote(column.name));
    if (Object.hasOwn(definitions, name)) {
      const keys = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
      if (JSON.stringify(keys) !== JSON.stringify(definitions[name as Table])) throw invalid();
    }
    const names = columns.map(column => column.name);
    const required = name === "projects" ? ["created_at", "platform_workspace_id", "platform_project_id", "portrait_ids_json"]
      : name === "portrait_assets" ? ["created_at", "file_path", "mime_type", "source_reference_id"] : [];
    if (required.some(column => !names.includes(column))) throw invalid();
    schemas.set(name, names); schemaEvidence.set(name, digest([a.sql, columns])); return names;
  };
  const lengths = (columns: string[]) => columns.map(column => `COALESCE(length(CAST(${quote(column)} AS BLOB)),0)`).join("+");
  const normalize = (row: Record<string, Cell | bigint>): Row => {
    for (const name of Object.keys(row)) if (typeof row[name] === "bigint") {
      const value = Number(row[name]); if (!Number.isSafeInteger(value)) throw invalid(); row[name] = value;
    }
    return row as Row;
  };
  const keyOf = (table: Table, row: Row): Cell[] => definitions[table].map(name => {
    const value = row[name];
    if (name === "sequence" || table === "job_events" && name === "id") { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(); }
    else id(value);
    return value;
  });
  const readOne = (db: Sqlite.Database, table: Table, columns: string[], key: Cell[]): LocatedRow | undefined => {
    stable();
    const where = definitions[table].map(name => `${quote(name)}=?`).join(" AND ");
    const size = db.prepare(`SELECT rowid AS ordinal, ${lengths(columns)} AS bytes FROM ${quote(table)} WHERE ${where}`).safeIntegers(true).get(...key) as { ordinal: bigint; bytes: bigint } | undefined;
    if (!size) return undefined;
    if (size.bytes < 0n || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.recordBytes)) throw Error("恢复关联记录超过数量或大小限制，未截断或保全");
    count(Number(size.bytes));
    return { ordinal: size.ordinal, row: normalize(db.prepare(`SELECT ${columns.map(quote).join(",")} FROM ${quote(table)} WHERE ${where}`).safeIntegers(true).get(...key) as Record<string, Cell | bigint>) };
  };
  const scan = (table: Table, column: string, value: Cell, accept: (row: Row, ordinal: bigint) => void) => {
    const columns = schema(table, true); if (!columns) return;
    const sizes = current.prepare(`SELECT rowid AS ordinal, ${lengths(columns)} AS bytes FROM ${quote(table)} WHERE ${quote(column)}=? ORDER BY rowid`).safeIntegers(true);
    const read = current.prepare(`SELECT ${columns.map(quote).join(",")} FROM ${quote(table)} WHERE rowid=?`).safeIntegers(true);
    for (const row of sizes.iterate(value) as Iterable<{ ordinal: bigint; bytes: bigint }>) {
      stable(); if (row.bytes < 0n || row.bytes > BigInt(MANAGED_RECEIPT_LIMITS.recordBytes)) throw Error("恢复关联记录超过数量或大小限制，未截断或保全");
      count(Number(row.bytes)); accept(normalize(read.get(row.ordinal) as Record<string, Cell | bigint>), row.ordinal);
    }
  };
  const sameIdentity = (table: Table, before: Row, after: Row) => {
    if (table === "ai_conversations") {
      const a = conversation(before), b = conversation(after);
      return digest([a.id, a.createdAt, a.projectId, a.engineThreadId]) === digest([b.id, b.createdAt, b.projectId, b.engineThreadId]);
    }
    const keys = table === "projects" ? ["id", "created_at", "platform_workspace_id", "platform_project_id"]
      : table === "portrait_assets" ? ["id", "created_at", "file_path", "mime_type", "source_reference_id"] : null;
    return keys ? digest(keys.map(name => before[name])) === digest(keys.map(name => after[name])) : digest(before) === digest(after);
  };
  const ensure = (table: Table, key: Cell[], supplied?: LocatedRow): Row => {
    const code = JSON.stringify([table, key]); if (loaded.has(code)) return loaded.get(code)!;
    const columns = schema(table)!;
    const located = supplied ?? readOne(current, table, columns, key); if (!located) throw invalid();
    const { row, ordinal } = located; if (JSON.stringify(keyOf(table, row)) !== JSON.stringify(key)) throw invalid();
    const before = readOne(staged, table, columns, key);
    if (before && !sameIdentity(table, before.row, row)) throw invalid();
    observed.set(code, { before: before ? digest(before.row) : null, current: digest(row), beforeOrdinal: before?.ordinal.toString() ?? null, currentOrdinal: ordinal.toString() }); loaded.set(code, row);
    if (before) return row;
    additions.set(code, { table, row, ordinal, columns, key, fingerprint: digest(row) });
    const child = (childTable: Table, column: string) => queue.push(() => scan(childTable, column, row.id, (childRow, childOrdinal) => ensure(childTable, keyOf(childTable, childRow), { row: childRow, ordinal: childOrdinal })));
    if (table === "projects") {
      let portraits: unknown; try { portraits = JSON.parse(String(row.portrait_ids_json)); } catch { throw invalid(); }
      if (!Array.isArray(portraits) || portraits.length > MANAGED_RECEIPT_LIMITS.records) throw invalid();
      for (const portrait of portraits) queue.push(() => {
        const portraitId = id(portrait);
        const official = current.prepare("SELECT 1 FROM platform_portraits WHERE id=?").get(portraitId);
        ensure(official ? "platform_portraits" : "portrait_assets", [portraitId]);
      });
      child("reference_assets", "project_id"); child("studio_handoffs", "project_id"); child("platform_results", "project_id");
    } else if (table === "ai_conversations") {
      const data = conversation(row); if (data.projectId !== null) queue.push(() => ensure("projects", [id(data.projectId)]));
      child("ai_messages", "conversation_id"); child("ai_generation_plans", "conversation_id"); child("ai_generation_plan_backups", "conversation_id");
    } else if (table === "portrait_assets" && row.source_reference_id != null) queue.push(() => ensure("reference_assets", [id(row.source_reference_id)]));
    else if (table === "reference_assets") {
      queue.push(() => ensure("projects", [id(row.project_id)]));
      if (row.source_shared_media_id != null) queue.push(() => ensure("shared_media_assets", [id(row.source_shared_media_id)]));
    } else if (table === "platform_results") {
      queue.push(() => ensure("projects", [id(row.project_id)]));
      if (row.job_id != null && !currentJobs.has(id(row.job_id))) throw invalid();
    } else if (table === "ai_messages") {
      const data = json(row.data_json); if (data.id !== row.id || data.conversationId !== row.conversation_id) throw invalid();
    } else if (table === "ai_generation_plans") {
      const data = json(row.data_json); if (data.conversationId !== row.conversation_id || !data.target || typeof data.target !== "object") throw invalid();
      queue.push(() => ensure("projects", [id((data.target as Record<string, unknown>).localProjectId)]));
    }
    return row;
  };
  staged.transaction(() => current.transaction(() => {
    stable();
    const rootSources = [
      { table: "jobs", columns: ["id", "project_id", "portrait_id"] },
      { table: "ai_generation_submissions", columns: ["id", "project_id", "conversation_id"] },
      { table: "ai_audio_transcriptions", columns: ["request_id", "conversation_id"] },
      { table: "ai_executions", columns: ["id", "conversation_id"] },
    ];
    for (const root of rootSources) {
      if (!schema(root.table, root.table !== "jobs")) continue;
      const sizes = current.prepare(`SELECT rowid AS ordinal, ${lengths(root.columns)} AS bytes FROM ${quote(root.table)} ORDER BY rowid`).safeIntegers(true);
      const read = current.prepare(`SELECT ${root.columns.map(quote).join(",")} FROM ${quote(root.table)} WHERE rowid=?`);
      for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
        stable(); if (size.bytes < 0n || size.bytes > BigInt(MANAGED_RECEIPT_LIMITS.recordBytes)) throw invalid(); count(Number(size.bytes));
        const row = read.get(size.ordinal) as Row; if (!row) throw invalid();
        rootEvidence.push([root.table, id(row.id ?? row.request_id), digest(row)]);
        if (root.table === "jobs") {
          const jobId = id(row.id); currentJobs.add(jobId);
          if (row.portrait_id != null) queue.push(() => ensure("portrait_assets", [id(row.portrait_id)]));
          if (!staged.prepare("SELECT 1 FROM jobs WHERE id=?").get(jobId)) queue.push(() => scan("job_events", "job_id", jobId, (event, ordinal) => ensure("job_events", keyOf("job_events", event), { row: event, ordinal })));
        }
        if (row.project_id != null) queue.push(() => ensure("projects", [id(row.project_id)]));
        if (row.conversation_id != null) queue.push(() => ensure("ai_conversations", [id(row.conversation_id)]));
      }
    }
    // Iterative closure handles cross-project source references without
    // recursive calls, duplicates, or unbounded application-stack growth.
    for (let index = 0; index < queue.length; index++) { stable(); if (queue.length > MANAGED_RECEIPT_LIMITS.records * 8) throw invalid(); queue[index](); }
    stable();
  })())();
  stable();
  // Message pagination uses rowid, not timestamps or UUIDs. Preserve source
  // order per table, without rounding SQLite's 64-bit ordinals to JS numbers.
  const entries = [...additions.values()].sort((a, b) => a.table.localeCompare(b.table, "en") || (a.ordinal < b.ordinal ? -1 : a.ordinal > b.ordinal ? 1 : 0));
  const report: ManagedReceiptParentPreview = {
    scope: "missing-receipt-parents-not-complete-restore", policy: "preserve-missing-current-records",
    token: digest({ roots: rootEvidence.sort(), schemas: [...schemaEvidence].sort(), observed: [...observed].sort(), additions: entries.map(entry => [entry.table, entry.key, entry.ordinal.toString(), entry.fingerprint]) }),
    records: entries.length, inspectedBytes: bytes, additions: entries.map(entry => ({ table: entry.table, key: entry.key as Array<string | number>, fingerprint: entry.fingerprint })),
    requiresFileReconciliation: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, activation: "review-required-no-replay", permitsActivation: false,
  };
  let started = false, finished = false;
  const write = (after: boolean) => {
    if (!staged.inTransaction) throw Error("恢复关联保全只能在候选回执事务中执行");
    stableSource();
    if (!after) { if (started) throw invalid(); if (managedReceiptDatabaseRevision(staged) !== targetRevision) throw invalid(); started = true; }
    else { if (!started || finished) throw invalid(); finished = true; }
    for (const table of Object.keys(definitions) as Table[]) {
      if (["platform_results", "job_events"].includes(table) !== after) continue;
      for (const entry of entries.filter(entry => entry.table === table)) {
        stableSource();
        // Plain INSERT: a newly appeared or conflicting object must fail,
        // never overwrite an existing draft, permission or result.
        staged.prepare(`INSERT INTO ${quote(table)} (${entry.columns.map(quote).join(",")}) VALUES (${entry.columns.map(() => "?").join(",")})`).run(...entry.columns.map(name => entry.row[name]));
      }
    }
  };
  return { report, beforeReceipts: () => write(false), afterReceipts: () => write(true), verify() {
    if (!staged.inTransaction || !started || !finished) throw invalid();
    const previousOrdinals = new Map<Table, bigint>();
    for (const entry of entries) {
      stableSource(); const where = definitions[entry.table].map(name => `${quote(name)}=?`).join(" AND ");
      const row = staged.prepare(`SELECT ${entry.columns.map(quote).join(",")} FROM ${quote(entry.table)} WHERE ${where}`).get(...entry.key);
      if (digest(row) !== entry.fingerprint) throw invalid();
      const position = staged.prepare(`SELECT rowid AS ordinal FROM ${quote(entry.table)} WHERE ${where}`).safeIntegers(true).get(...entry.key) as { ordinal: bigint } | undefined;
      const previous = previousOrdinals.get(entry.table);
      if (!position || previous !== undefined && position.ordinal <= previous) throw invalid();
      previousOrdinals.set(entry.table, position.ordinal);
    }
    stableSource();
  } };
}
