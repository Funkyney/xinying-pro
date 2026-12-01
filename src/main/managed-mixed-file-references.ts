import path from "node:path";
import { createHash } from "node:crypto";
import type Sqlite from "better-sqlite3";
import { MANAGED_ORIGINAL_ROOTS, previewManagedFileReferences, type ManagedFileReference, type ManagedFileReferencePreview } from "./managed-file-references";
import { managedReceiptDatabaseRevision } from "./managed-receipt-comparison";

type Snapshot = Omit<Parameters<typeof previewManagedFileReferences>[1], "destination">;
export interface ManagedMixedFileReference extends ManagedFileReference {
  origin: { kind: "backup" | "current"; backupId: string; manifestToken: string; sourceRelativePath?: string };
}
export interface ManagedMixedFileReferencePreview extends ManagedFileReferencePreview {
  scope: "selected-mixed-candidate-known-file-references-not-complete-restore";
  candidateToken: string; uniqueReferences: number; references: ManagedMixedFileReference[];
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** INTERNAL read-only projection. Host must first verify both immutable
 * snapshots, the held candidate and every actual mapped file. It must pass
 * only its own recomputed relative mappings, never renderer/model paths.
 * Verified alternatives are NOT permissions or a choice of winning version. */
export function previewManagedMixedFileReferences(database: Sqlite.Database,
  input: { backup: Snapshot; current: Snapshot; currentMappings: Array<{ sourcePath: string; destinationPath: string }>; destination: string; candidateToken: string },
  check: () => void): ManagedMixedFileReferencePreview {
  check(); if (!/^[a-f0-9]{64}$/.test(input.candidateToken)) throw Error("混合候选标识无效，未改写路径");
  const revision = managedReceiptDatabaseRevision(database), mappings = new Map(input.currentMappings.map(item => [item.sourcePath, item.destinationPath]));
  const sourcePaths = new Set(input.current.entries.map(entry => entry.path)), destinationPaths = new Set<string>();
  const safe = (value: string) => typeof value === "string" && value.length > 0 && value.length <= 2048 && value.split("/").length <= 64
    && value.split("/").every(part => part.length > 0 && part.length <= 255 && !/[\\:\u0000-\u001f<>"|?*]/.test(part) && ![".", ".."].includes(part) && !/[. ]$/.test(part)
      && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
  if (mappings.size !== input.currentMappings.length || input.currentMappings.some(item => {
    const key = typeof item.destinationPath === "string" ? item.destinationPath.normalize("NFC").toLowerCase() : "";
    if (!safe(item.sourcePath) || !safe(item.destinationPath) || !sourcePaths.has(item.sourcePath)
      || !(MANAGED_ORIGINAL_ROOTS as readonly string[]).includes(item.sourcePath.split("/")[0]) || item.sourcePath.split("/")[0] !== item.destinationPath.split("/")[0] || destinationPaths.has(key)) return true;
    destinationPaths.add(key); return false;
  })) throw Error("混合候选映射重复、越界或缺少选定来源，未改写路径");
  const projections = [input.backup, input.current].map(snapshot => previewManagedFileReferences(database, { ...snapshot, destination: input.destination }, check));
  const [backup, current] = projections;
  if (managedReceiptDatabaseRevision(database) !== revision || backup.references.length !== current.references.length
    || JSON.stringify(backup.coverage) !== JSON.stringify(current.coverage)) throw Error("混合候选引用在核对期间变化，未改写路径");
  const references: ManagedMixedFileReference[] = [];
  for (let index = 0; index < backup.references.length; index++) {
    check(); const original = backup.references[index], recent = current.references[index];
    if (["source", "ordinal", "field", "recordFingerprint", "storedPathSha256", "disposition"].some(key => original[key as keyof ManagedFileReference] !== recent[key as keyof ManagedFileReference])) throw Error("混合候选引用身份变化，未改写路径");
    for (const [kind, snapshot, reference] of [["backup", input.backup, original], ["current", input.current, recent]] as const) {
      const relativePath = reference.relativePath && kind === "current" ? mappings.get(reference.relativePath) ?? reference.relativePath : reference.relativePath;
      const { selectionToken: sourceToken, ...fields } = reference;
      const value = { ...fields, ...(relativePath ? { relativePath } : {}),
        ...(reference.proposedPath && relativePath ? { proposedPath: path.join(backup.destination, ...relativePath.split("/")) } : {}),
        origin: { kind, backupId: snapshot.backupId, manifestToken: snapshot.manifestToken, ...(reference.relativePath ? { sourceRelativePath: reference.relativePath } : {}) } };
      references.push({ ...value, selectionToken: hash({ candidateToken: input.candidateToken, sourceToken, value }) });
    }
  }
  const counts = { ...backup.counts }; for (const status of Object.keys(counts) as Array<keyof typeof counts>) counts[status] += current.counts[status];
  check(); if (managedReceiptDatabaseRevision(database) !== revision) throw Error("混合候选引用在核对期间变化，未改写路径");
  return { ...backup, scope: "selected-mixed-candidate-known-file-references-not-complete-restore", candidateToken: input.candidateToken,
    manifestToken: input.candidateToken, token: hash({ candidateToken: input.candidateToken, destination: backup.destination, references, coverage: backup.coverage }),
    uniqueReferences: backup.references.length, references, counts,
    exclusions: [...backup.exclusions, "version choices, external/derived originals, mixed grants and private engine sessions are not restored"] };
}
