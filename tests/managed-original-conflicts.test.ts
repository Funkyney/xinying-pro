import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";
import { compareManagedBackupOriginals, compareManagedBackupReceiptParents, createManagedDataBackup, inspectManagedDataBackup,
  previewManagedOriginalConflictResolution, stageManagedDataRecoveryWithCurrentOriginals,
  type ManagedBackupControl, type ManagedOriginalsSelection } from "../src/main/managed-data-backup";

const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
describe("explicit keep-both resolution of original snapshot conflicts", () => {
  let root: string, source: string, archive: string, recent: string, destination: string, db: XinyingDatabase, control: ManagedBackupControl, abort: AbortController;
  const operations: Promise<unknown>[] = [], readers: Sqlite.Database[] = [];
  const stage = (...args: Parameters<typeof stageManagedDataRecoveryWithCurrentOriginals>) => {
    const operation = stageManagedDataRecoveryWithCurrentOriginals(...args); operations.push(operation); return operation;
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-original-conflicts-"));
    source = path.join(root, "source"); archive = path.join(root, "archive"); recent = path.join(root, "recent"); destination = path.join(root, "held");
    db = new XinyingDatabase(createAppPaths(source).databasePath);
    abort = new AbortController(); control = { assertIdle() {}, signal: abort.signal };
  });
  afterEach(async () => {
    abort.abort(Error("synthetic fixture finished")); await Promise.allSettled(operations.splice(0));
    for (const reader of readers.splice(0)) if (reader.open) reader.close(); if (db.db.open) db.close();
    // Preserve all new diagnostic fixtures, including passing attempts.
  });
  function file(name: string, bytes: string) {
    const target = path.join(source, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes); return target;
  }
  async function fixture(kind = "contents") {
    const oldPath = kind === "unicode" ? "assets/caf\u00e9.txt" : kind === "directory-to-file" || kind === "directory-case" ? "assets/Subject/old.txt" : "assets/subject.txt";
    const original = file(oldPath, "backup-private-original"), backup = await createManagedDataBackup(source, archive, control);
    let newPath = oldPath;
    if (kind === "contents") fs.writeFileSync(original, "current-private-original");
    if (kind === "file-to-directory") { fs.unlinkSync(original); fs.mkdirSync(original); newPath = `${oldPath}/new.txt`; file(newPath, "current-private-original"); }
    if (kind === "directory-to-file") { fs.unlinkSync(original); fs.rmdirSync(path.dirname(original)); newPath = "assets/Subject"; file(newPath, "current-private-original"); }
    if (kind === "directory-case") { fs.renameSync(path.dirname(original), path.join(source, "assets/SUBJECT")); newPath = "assets/SUBJECT/old.txt"; file("assets/SUBJECT/new.txt", "current-child"); }
    if (kind === "unicode") { newPath = "assets/cafe\u0301.txt"; fs.renameSync(original, path.join(source, newPath)); }
    file("outputs/unrelated-new.mov", "unrelated-original");
    const current = await createManagedDataBackup(source, recent, control);
    const currentDb = new Sqlite(path.join(recent, "payload/xinying.sqlite3"), { readonly: true }); readers.push(currentDb);
    const parents = await compareManagedBackupReceiptParents(archive, backup.token, currentDb, control);
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    const resolution = await previewManagedOriginalConflictResolution(archive, backup.token, recent, current.token, control);
    const selection: ManagedOriginalsSelection = { originalsToken: originals.token, conflictResolutionToken: resolution.token,
      backupLedgerToken: parents.backupLedgerToken, currentLedgerToken: parents.currentLedgerToken, parentToken: parents.token };
    return { backup, current, originals, resolution, selection, oldPath, newPath };
  }
  it.each(["contents", "file-to-directory", "directory-to-file", "directory-case", "unicode"])("preserves both %s versions, exact mappings and unaffected additions", async kind => {
    const f = await fixture(kind), oldDatabase = hash(path.join(archive, "payload/xinying.sqlite3")), currentDatabase = hash(path.join(recent, "payload/xinying.sqlite3"));
    expect(f.resolution).toMatchObject({ scope: "explicit-keep-both-originals-not-complete-restore", policy: "keep-backup-path-relocate-current-conflicts", permitsActivation: false });
    expect(fs.existsSync(destination)).toBe(false);
    const moved = f.resolution.copies.find(item => item.sourcePath === f.newPath)!;
    expect(moved.destinationPath).not.toBe(f.newPath); expect(moved.destinationPath).toContain(`recovered-${f.current.id}/`);
    const result = await stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, control);
    expect(fs.readFileSync(path.join(destination, f.oldPath), "utf8")).toBe("backup-private-original");
    expect(hash(path.join(destination, moved.destinationPath))).toBe(hash(path.join(recent, "payload", f.newPath)));
    expect(fs.readFileSync(path.join(destination, "outputs/unrelated-new.mov"), "utf8")).toBe("unrelated-original");
    if (kind === "directory-case") {
      const child = f.resolution.copies.find(item => item.sourcePath === "assets/SUBJECT/new.txt")!;
      expect(child.destinationPath).toContain(`recovered-${f.current.id}/SUBJECT/new.txt`);
      expect(fs.readFileSync(path.join(destination, child.destinationPath), "utf8")).toBe("current-child");
    }
    expect(result.conflictResolution).toEqual(f.resolution); expect(result.permitsActivation).toBe(false);
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-originals.json"), "utf8"));
    const mapping = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-original-mappings.json"), "utf8"));
    expect(mapping.conflictResolution).toEqual(f.resolution);
    expect(proof.mappingsSha256).toBe(hash(path.join(destination, "managed-recovery-original-mappings.json")));
    expect(proof.conflictResolutionToken).toBe(f.resolution.token);
    expect(proof.database.sha256).toBe(hash(path.join(destination, "xinying.sqlite3")));
    expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(oldDatabase); expect(hash(path.join(recent, "payload/xinying.sqlite3"))).toBe(currentDatabase);
    expect(await inspectManagedDataBackup(archive, control)).toEqual(f.backup); expect(await inspectManagedDataBackup(recent, control)).toEqual(f.current);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
    expect(JSON.stringify(result)).not.toContain("private-original"); expect(JSON.stringify(mapping)).not.toContain(source);
    const candidate = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true }); readers.push(candidate);
    expect(candidate.pragma("integrity_check", { simple: true })).toBe("ok"); expect(candidate.pragma("foreign_key_check")).toEqual([]);
    const files = f.resolution.additions.filter(item => !item.directory).length;
    expect(result.files).toBe(f.backup.files + files); expect(proof.files).toBe(files);
  });
  it.each(["missing", "stale", "wrong-originals", "changed-source"])("rejects %s resolution before creating any candidate", async kind => {
    const f = await fixture(), selected = { ...f.selection };
    if (kind === "missing") delete selected.conflictResolutionToken;
    if (kind === "stale") selected.conflictResolutionToken = "0".repeat(64);
    if (kind === "wrong-originals") selected.originalsToken = "0".repeat(64);
    if (kind === "changed-source") fs.appendFileSync(path.join(recent, "payload", f.newPath), "late-change");
    await expect(stage(archive, destination, f.backup.token, recent, f.current.token, selected, control)).rejects.toThrow();
    expect(fs.existsSync(destination)).toBe(false);
  });
  it("does not use changed live files in place of the selected snapshots", async () => {
    const f = await fixture(); fs.writeFileSync(path.join(source, f.newPath), "newer-live-bytes");
    await stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, control);
    const moved = f.resolution.copies.find(item => item.sourcePath === f.newPath)!;
    expect(fs.readFileSync(path.join(destination, moved.destinationPath), "utf8")).toBe("current-private-original");
    expect(fs.readFileSync(path.join(source, f.newPath), "utf8")).toBe("newer-live-bytes");
  });
  it("refuses a reserved relocation directory already present in the other archive", async () => {
    const f = await fixture();
    file(`assets/recovered-${f.current.id}/retained.txt`, "never-overwrite-this-version");
    file(f.oldPath, "backup-private-original");
    const occupied = path.join(root, "occupied-archive"), backup = await createManagedDataBackup(source, occupied, control);
    await expect(previewManagedOriginalConflictResolution(occupied, backup.token, recent, f.current.token, control)).rejects.toThrow(/专用目录/);
    expect(fs.existsSync(destination)).toBe(false);
    expect(fs.readFileSync(path.join(occupied, `payload/assets/recovered-${f.current.id}/retained.txt`), "utf8")).toBe("never-overwrite-this-version");
  });
  it("rejects a keep-both token when there are no conflicts, rather than changing policy implicitly", async () => {
    const backup = await createManagedDataBackup(source, archive, control), current = await createManagedDataBackup(source, recent, control);
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    await expect(previewManagedOriginalConflictResolution(archive, backup.token, recent, current.token, control)).rejects.toThrow(/没有/);
    await expect(stage(archive, destination, backup.token, recent, current.token,
      { originalsToken: originals.token, conflictResolutionToken: "0".repeat(64), backupLedgerToken: "0".repeat(64), currentLedgerToken: "0".repeat(64) }, control)).rejects.toThrow(/没有/);
    expect(fs.existsSync(destination)).toBe(false);
  });
  it("binds deterministic source mappings to both complete snapshots, without duplicate destinations", async () => {
    const f = await fixture("directory-case");
    expect(await previewManagedOriginalConflictResolution(archive, f.backup.token, recent, f.current.token, control)).toEqual(f.resolution);
    expect(new Set(f.resolution.copies.map(item => item.sourcePath)).size).toBe(f.resolution.copies.length);
    expect(new Set(f.resolution.additions.map(item => item.path.normalize("NFC").toLowerCase())).size).toBe(f.resolution.additions.length);
    expect(f.resolution.copies.filter(item => item.sourcePath.startsWith("assets/SUBJECT"))).toHaveLength(3);
    for (const item of f.resolution.additions) expect(item.path).not.toContain("\\");
  });
  it.each(["cancel", "mapping", "copied-original", "completion", "sidecar"])("rejects late %s changes and leaves the candidate held", async kind => {
    const f = await fixture(); let injected = false;
    const moved = f.resolution.copies.find(item => item.sourcePath === f.newPath)!;
    await expect(stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, { ...control, assertIdle() {
      const mapping = path.join(destination, "managed-recovery-original-mappings.json"), completion = path.join(destination, "managed-recovery-originals.json");
      if (injected || !fs.existsSync(kind === "completion" || kind === "sidecar" || kind === "copied-original" ? completion : mapping)) return;
      injected = true;
      if (kind === "cancel") abort.abort(Error("synthetic conflict cancellation"));
      else fs.appendFileSync(kind === "mapping" ? mapping : kind === "completion" ? completion : kind === "sidecar" ? path.join(destination, "xinying.sqlite3-wal") : path.join(destination, moved.destinationPath), "late-change");
    } })).rejects.toThrow();
    expect(injected).toBe(true); expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
});
