import path from "node:path";
import { createHash } from "node:crypto";
import type Sqlite from "better-sqlite3";
import { managedReceiptDatabaseRevision } from "./managed-receipt-comparison";
import { managedDerivedFileReferences } from "./managed-derived-file-references";

export const MANAGED_ORIGINAL_ROOTS = ["assets", "shared-media", "portraits", "job-snapshots", "outputs", "ai-chat-attachments", "ai-file-history", "ai-script-runs", "ai-workbench-backups"] as const;
export const MANAGED_FILE_REFERENCE_LIMITS = { records: 50_000, references: 100_000, recordBytes: 4 * 1024 ** 2, totalBytes: 64 * 1024 ** 2 } as const;
type Entry = { path: string; directory: true } | { path: string; directory: false; bytes: number; sha256: string };
type Disposition = "local-asset-rebind-review" | "reauthorize-workspace" | "reselect-draft-and-source-version" | "revalidate-generation-plan" | "preserve-history-use-separate-resolution";
type Status = "verified-file" | "verified-directory" | "missing-original" | "external-reference" | "excluded-managed-root" | "invalid-path" | "portable-path-conflict" | "content-mismatch" | "type-mismatch" | "identity-mismatch" | "recycled-or-unknown";
export interface ManagedFileReference {
  source: string; ordinal: string; field: string; recordFingerprint: string; storedPathSha256: string; selectionToken: string;
  disposition: Disposition; status: Status;
  relativePath?: string; proposedPath?: string;
  evidence?: "manifest-only" | "database-content-and-manifest";
  location?: "derived-copy";
}
export interface ManagedFileReferencePreview {
  scope: "selected-snapshot-known-file-references-not-complete-restore" | "selected-mixed-candidate-known-file-references-not-complete-restore";
  backupId: string; manifestToken: string; token: string; destination: string;
  candidateVerified: false; permitsActivation: false; activation: "review-required-no-replay";
  requiresPermissionRevalidation: true; requiresPlatformRevalidation: true; requiresEngineReconciliation: true;
  coverage: Array<{ source: string; state: "present" | "absent"; records: number }>;
  records: number; inspectedBytes: number; references: ManagedFileReference[];
  counts: Record<Status, number>; exclusions: string[];
}
interface Field { keys: string[]; disposition: Disposition; hash?: string; size?: string; directory?: boolean; directoryFromKind?: boolean; directoryFromOperation?: boolean; anyType?: boolean }
interface Column { name: string; json?: true; fields: Field[] }
interface Source { table: string; columns: Column[] }
const local = "local-asset-rebind-review", history = "preserve-history-use-separate-resolution", plan = "revalidate-generation-plan";
const field = (keys: string[], disposition: Disposition, extra: Partial<Field> = {}): Field => ({ keys, disposition, ...extra });
const materialFields = (prefix: string[], disposition: Disposition) => [field([...prefix, "materials", "*", "path"], disposition)];
// Explicit schemas, not recursive searches through prompts or arbitrary keys.
// Submitted plans and receipts are immutable evidence, even when paths match.
const SOURCES: Source[] = [
  ...["shared_media_assets", "reference_assets"].map(table => ({ table, columns: [
    { name: "file_path", fields: [field([], local, { hash: "sha256", size: "file_size" })] },
    { name: "sha256", fields: [] }, { name: "file_size", fields: [] },
  ] })),
  { table: "portrait_assets", columns: [{ name: "file_path", fields: [field([], local)] }] },
  { table: "platform_results", columns: [{ name: "output_path", fields: [field([], local)] }] },
  { table: "jobs", columns: [
    { name: "output_path", fields: [field([], history)] },
    { name: "references_json", json: true, fields: [field(["*", "filePath"], history, { hash: "sha256", size: "fileSize" })] },
  ] },
  { table: "ai_conversations", columns: [{ name: "data_json", json: true, fields: [
    field(["workspace", "root"], "reauthorize-workspace", { directory: true }),
    field(["draftAttachments", "*", "path"], "reselect-draft-and-source-version", { directoryFromKind: true }),
  ] }] },
  { table: "ai_messages", columns: [{ name: "data_json", json: true, fields: [field(["attachments", "*", "path"], history, { directoryFromKind: true })] }] },
  { table: "ai_generation_plans", columns: [{ name: "data_json", json: true, fields: [
    ...materialFields(["manifest"], plan), field(["sources", "*", "path"], plan),
  ] }] },
  { table: "ai_generation_plan_backups", columns: [{ name: "data_json", json: true, fields: [field(["references", "*", "filePath"], history, { hash: "sha256", size: "fileSize" })] }] },
  { table: "ai_generation_submissions", columns: [{ name: "plan_json", json: true, fields: [
    ...materialFields(["manifest"], history), field(["sources", "*", "path"], history),
  ] }] },
  { table: "ai_audio_transcriptions", columns: [{ name: "data_json", json: true, fields: [field(["receipt", "path"], history)] }] },
  { table: "ai_attachment_archives", columns: [{ name: "data_json", json: true, fields: [field(["attachment", "path"], history, { directoryFromKind: true })] }] },
  { table: "ai_attachment_recycling", columns: [{ name: "snapshot_json", json: true, fields: [field(["path"], history, { directory: true })] }] },
  { table: "result_reuse_imports", columns: [{ name: "data_json", json: true, fields: [field(["filePath"], "reselect-draft-and-source-version", { hash: "sha256", size: "fileSize" })] }] },
  // Audit records never authorize a new read/write. Their original paths and
  // denied/unknown states remain immutable, even when a copy can be located.
  { table: "ai_file_access", columns: [{ name: "path", fields: [field([], history, { anyType: true })] }] },
  { table: "ai_file_operations", columns: [{ name: "record", json: true, fields: [
    field(["path"], history, { directoryFromOperation: true }), field(["destination"], history, { directoryFromOperation: true }),
  ] }] },
  { table: "ai_text_backups", columns: [
    { name: "path", fields: [field([], history)] }, { name: "id", fields: [] }, { name: "conversation_id", fields: [] },
    { name: "content_sha256", fields: [] }, { name: "size", fields: [] },
  ] },
  { table: "ai_script_runs", columns: [
    { name: "record", json: true, fields: [field(["path"], history, { hash: "sha256" }), field(["cwd"], history, { directory: true })] },
    { name: "request_id", fields: [] }, { name: "conversation_id", fields: [] }, { name: "signature", fields: [] },
  ] },
];
const EXCLUSIONS = ["settings and stored credentials", "engine databases, sessions and Skill contents", "renderer recovery draft contents",
  "legacy records without explicit copy metadata, other derived locations and embedded file contents", "script interpreters, arguments, output and directory-operation semantics beyond recorded type",
  "unrecognized tables, JSON fields and future schemas", "candidate filesystem and external source files"];
const IDENTITY_COLUMNS: Record<string, string[]> = { ai_messages: ["id", "conversation_id"], ai_attachment_archives: ["message_id", "attachment_id", "conversation_id"],
  ai_attachment_recycling: ["message_id", "conversation_id"], ai_generation_plan_backups: ["id", "conversation_id"] };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const invalid = () => Error("文件引用结构或范围无效，未改写路径、授权或任务");
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const safePart = (part: string) => !!part && part.length <= 255 && !/[\\:\u0000-\u001f<>"|?*]/.test(part) && ![".", ".."].includes(part)
  && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part);
const portable = (value: string) => value.normalize("NFC").toLowerCase();

/** Lexical only. Never resolve/realpath/stat a root or a database reference.
 * Reject traversal/device syntax rather than normalizing it into authority. */
function absolute(value: unknown): { windows: boolean; anchor: string; parts: string[] } | null {
  if (typeof value !== "string" || !value || value.length > 8192 || /[\u0000-\u001f]/.test(value)) return null;
  const windows = /^[a-z]:[\\/]/i.test(value) || value.startsWith("\\\\");
  if (windows) {
    if (/^\\\\[?.]\\/.test(value)) return null;
    const normalized = value.replace(/\\/g, "/"), drive = /^[a-z]:\//i.exec(normalized), unc = /^\/\/([^/]+)\/([^/]+)(?:\/|$)/.exec(normalized);
    if (!drive && !unc) return null;
    if (unc && (!safePart(unc[1]) || !safePart(unc[2]))) return null;
    const anchor = drive ? drive[0].toLowerCase() : `//${unc![1].toLowerCase()}/${unc![2].toLowerCase()}/`;
    const rest = normalized.slice(drive ? drive[0].length : unc![0].length).replace(/\/$/, "");
    const parts = rest ? rest.split("/") : [];
    return parts.every(safePart) ? { windows, anchor, parts } : null;
  }
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  const rest = value.slice(1).replace(/\/$/, ""), parts = rest ? rest.split("/") : [];
  return parts.every(safePart) ? { windows, anchor: "/", parts } : null;
}

function classify(value: unknown, parent: Record<string, unknown>, spec: Field, root: NonNullable<ReturnType<typeof absolute>>, entries: Map<string, Entry>, folded: Map<string, Entry>, destination: string): Pick<ManagedFileReference, "status" | "relativePath" | "proposedPath" | "evidence"> {
  const parsed = absolute(value); if (!parsed) return { status: "invalid-path" };
  const samePart = (a: string, b: string) => root.windows ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (root.windows !== parsed.windows || root.anchor !== parsed.anchor || root.parts.length > parsed.parts.length || root.parts.some((part, i) => !samePart(part, parsed.parts[i]))) return { status: "external-reference" };
  const relativePath = parsed.parts.slice(root.parts.length).join("/");
  if (!MANAGED_ORIGINAL_ROOTS.some(original => relativePath === original || relativePath.startsWith(`${original}/`))) return {
    status: folded.has(portable(relativePath)) ? "portable-path-conflict" : "excluded-managed-root", ...(relativePath ? { relativePath } : {}),
  };
  const entry = entries.get(relativePath);
  if (!entry) return { status: folded.has(portable(relativePath)) ? "portable-path-conflict" : "missing-original", relativePath };
  const directory = Boolean(spec.directory || spec.directoryFromKind && parent.kind === "directory" || spec.directoryFromOperation && (parent.directory === true || parent.action === "mkdir"));
  if (!spec.anyType && entry.directory !== directory) return { status: "type-mismatch", relativePath };
  const expectedHash = spec.hash ? parent[spec.hash] : undefined, expectedSize = spec.size ? parent[spec.size] : undefined;
  if (!entry.directory && (spec.hash && (typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/i.test(expectedHash) || expectedHash.toLowerCase() !== entry.sha256)
    || spec.size && (!Number.isSafeInteger(expectedSize) || expectedSize !== entry.bytes))) return { status: "content-mismatch", relativePath };
  return { status: entry.directory ? "verified-directory" : "verified-file", relativePath, proposedPath: path.join(destination, ...relativePath.split("/")),
    evidence: spec.hash || spec.size ? "database-content-and-manifest" : "manifest-only" };
}

/** INTERNAL read-only projection. The host MUST verify the whole immutable
 * snapshot first. No path grants, arbitrary file reads, SQL writes or replay.
 * A proposed path does not prove a candidate exists or is safe to activate. */
export function previewManagedFileReferences(database: Sqlite.Database, input: { backupId: string; manifestToken: string; sourceDataDir: string; destination: string; entries: Entry[] }, check: () => void): ManagedFileReferencePreview {
  check(); if (!database.open || database.inTransaction || !/^[a-f0-9]{64}$/.test(input.manifestToken) || !path.isAbsolute(input.destination)) throw invalid();
  const root = absolute(input.sourceDataDir); if (!root || !root.parts.length) throw invalid();
  const entries = new Map(input.entries.map(entry => [entry.path, entry])), folded = new Map(input.entries.map(entry => [portable(entry.path), entry]));
  if (entries.size !== input.entries.length || folded.size !== entries.size) throw invalid();
  const destination = path.resolve(input.destination), revision = managedReceiptDatabaseRevision(database), references: ManagedFileReference[] = [];
  const coverage: ManagedFileReferencePreview["coverage"] = [], fingerprints: unknown[] = [];
  const derived = managedDerivedFileReferences(MANAGED_FILE_REFERENCE_LIMITS.references, check);
  let records = 0, inspectedBytes = 0;
  database.transaction(() => {
    for (const source of SOURCES) {
      check(); const schema = database.prepare("SELECT type, sql FROM main.sqlite_schema WHERE name = ? COLLATE NOCASE").all(source.table) as Array<{ type: string; sql: string }>;
      if (!schema.length) { coverage.push({ source: source.table, state: "absent", records: 0 }); continue; }
      if (schema.length !== 1 || schema[0].type !== "table" || !/^CREATE\s+TABLE\s/i.test(schema[0].sql)) throw invalid();
      const table = database.prepare("SELECT wr FROM pragma_table_list WHERE schema = 'main' AND name = ? COLLATE NOCASE").get(source.table) as { wr: number } | undefined;
      const columns = database.prepare(`PRAGMA main.table_xinfo("${source.table}")`).all() as Array<{ name: string; hidden: number }>;
      if (!table || table.wr !== 0 || columns.some(column => column.hidden !== 0 || ["rowid", "_rowid_", "oid"].includes(column.name.toLowerCase()))
        || source.columns.some(column => !columns.some(actual => actual.name === column.name))) throw invalid();
      const optional = (IDENTITY_COLUMNS[source.table] ?? []).filter(name => columns.some(column => column.name === name));
      const names = [...source.columns.map(column => column.name), ...optional].map(name => `"${name}"`), length = names.map(name => `COALESCE(length(CAST(${name} AS BLOB)), 0)`).join(" + ");
      const sizes = database.prepare(`SELECT rowid AS ordinal, ${length} AS bytes FROM main."${source.table}" ORDER BY rowid`).safeIntegers(true);
      const values = database.prepare(`SELECT ${names.join(", ")} FROM main."${source.table}" WHERE rowid = ?`);
      let sourceRecords = 0;
      for (const size of sizes.iterate() as Iterable<{ ordinal: bigint; bytes: bigint }>) {
        check();
        if (records >= MANAGED_FILE_REFERENCE_LIMITS.records || size.bytes < 0n || size.bytes > BigInt(MANAGED_FILE_REFERENCE_LIMITS.recordBytes)
          || size.bytes > BigInt(MANAGED_FILE_REFERENCE_LIMITS.totalBytes - inspectedBytes)) throw Error("文件引用超过核对数量或大小上限，未截断报告");
        records++; sourceRecords++; inspectedBytes += Number(size.bytes);
        const row = values.get(size.ordinal) as Record<string, unknown> | undefined; if (!row) throw invalid();
        const ordinal = size.ordinal.toString(), recordFingerprint = hash(row); fingerprints.push([source.table, ordinal, recordFingerprint]);
        derived.observeRow({ source: source.table, ordinal, recordFingerprint }, row);
        for (const column of source.columns) {
          if (!column.fields.length) continue;
          let value = row[column.name];
          if (column.json) {
            if (typeof value !== "string") throw invalid();
            try { value = JSON.parse(value); } catch { throw invalid(); }
            if (!object(value) && !Array.isArray(value)) throw invalid();
            derived.observe({ source: source.table, ordinal, recordFingerprint }, row, value);
          }
          for (const spec of column.fields) {
            const walk = (node: unknown, keys: string[], location: string[], parent: Record<string, unknown>) => {
              check(); if (node == null) return;
              if (!keys.length) {
                if (node === "") return;
                if (references.length >= MANAGED_FILE_REFERENCE_LIMITS.references) throw Error("文件引用数量超过核对上限，未截断报告");
                const reference = { source: source.table, ordinal, field: location.join("/"), recordFingerprint, storedPathSha256: hash(node), disposition: spec.disposition,
                  ...classify(node, parent, spec, root, entries, folded, destination) };
                references.push({ ...reference, selectionToken: hash(reference) }); return;
              }
              const [key, ...tail] = keys;
              if (key === "*") { if (!Array.isArray(node)) throw invalid(); for (let i = 0; i < node.length; i++) walk(node[i], tail, [...location, String(i)], parent); }
              else { if (!object(node)) throw invalid(); if (Object.hasOwn(node, key)) walk(node[key], tail, [...location, key], node); }
            };
            walk(value, spec.keys, [column.name], row);
          }
        }
      }
      coverage.push({ source: source.table, state: "present", records: sourceRecords });
    }
    for (const item of derived.finish()) {
      check(); if (references.length >= MANAGED_FILE_REFERENCE_LIMITS.references) throw Error("文件引用数量超过核对上限，未截断报告");
      const { issue, sha256, bytes, relativePath, ...identity } = item;
      const classified = issue ? { status: issue } : classify(`${input.sourceDataDir.replace(/[\\/]$/, "")}/${relativePath}`, { sha256, bytes },
        field([], history, { hash: "sha256", ...(bytes === undefined ? {} : { size: "bytes" }) }), root, entries, folded, destination);
      const reference: Omit<ManagedFileReference, "selectionToken"> = { ...identity, disposition: history, ...classified };
      references.push({ ...reference, selectionToken: hash(reference) });
    }
    check(); if (managedReceiptDatabaseRevision(database) !== revision) throw Error("数据库在文件引用核对期间变化，请重新核对");
  })();
  check(); if (managedReceiptDatabaseRevision(database) !== revision) throw Error("数据库在文件引用核对期间变化，请重新核对");
  const counts = Object.fromEntries(["verified-file", "verified-directory", "missing-original", "external-reference", "excluded-managed-root", "invalid-path", "portable-path-conflict", "content-mismatch", "type-mismatch", "identity-mismatch", "recycled-or-unknown"].map(status => [status, 0])) as Record<Status, number>;
  for (const reference of references) counts[reference.status]++;
  return { scope: "selected-snapshot-known-file-references-not-complete-restore", backupId: input.backupId, manifestToken: input.manifestToken,
    token: hash({ backupId: input.backupId, manifestToken: input.manifestToken, sourceDataDir: input.sourceDataDir, destination, coverage, fingerprints, references }), destination,
    candidateVerified: false, permitsActivation: false, activation: "review-required-no-replay", requiresPermissionRevalidation: true, requiresPlatformRevalidation: true, requiresEngineReconciliation: true,
    coverage, records, inspectedBytes, references, counts, exclusions: [...EXCLUSIONS] };
}
