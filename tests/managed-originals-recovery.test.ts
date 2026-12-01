import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";
import { AiStore } from "../src/main/ai/store";
import { compareManagedBackupOriginals, compareManagedBackupReceiptParents, createManagedDataBackup, inspectManagedDataBackup,
  stageManagedDataRecoveryWithCurrentOriginals, type ManagedBackupControl } from "../src/main/managed-data-backup";

const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
describe("explicit additive original recovery from two verified managed snapshots", () => {
  let root: string, source: string, archive: string, recent: string, destination: string, db: XinyingDatabase, control: ManagedBackupControl, abort: AbortController;
  const readers: Sqlite.Database[] = [];
  const operations: Promise<unknown>[] = [];
  const stage = (...args: Parameters<typeof stageManagedDataRecoveryWithCurrentOriginals>) => {
    const operation = stageManagedDataRecoveryWithCurrentOriginals(...args); operations.push(operation); return operation;
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-originals-recovery-"));
    source = path.join(root, "source"); archive = path.join(root, "archive"); recent = path.join(root, "recent"); destination = path.join(root, "held");
    db = new XinyingDatabase(createAppPaths(source).databasePath);
    new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    abort = new AbortController(); control = { assertIdle() {}, signal: abort.signal };
  });
  afterEach(async context => {
    abort.abort(Error("synthetic fixture finished")); await Promise.allSettled(operations.splice(0));
    for (const reader of readers.splice(0)) if (reader.open) reader.close();
    if (db.db.open) db.close();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-originals-recovery-/);
    if (context.task.result?.state === "fail") process.stderr.write(`Retained synthetic diagnostic directory: ${root}\n`);
    else fs.rmSync(root, { recursive: true, force: true });
  });
  function file(name: string, value = "private-original-bytes") {
    const target = path.join(source, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, value); return target;
  }
  async function fixture() {
    file("assets/retained.txt", "retained-backup-original");
    const backup = await createManagedDataBackup(source, archive, control);
    file("assets/new/reference.png"); file("outputs/new/original.mov"); file("ai-chat-attachments/new/audio.wav");
    const current = await createManagedDataBackup(source, recent, control);
    const currentDb = new Sqlite(path.join(recent, "payload/xinying.sqlite3"), { readonly: true, fileMustExist: true }); readers.push(currentDb);
    const parents = await compareManagedBackupReceiptParents(archive, backup.token, currentDb, control);
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    return { backup, current, originals, selection: { backupLedgerToken: parents.backupLedgerToken, currentLedgerToken: parents.currentLedgerToken, parentToken: parents.token, originalsToken: originals.token } };
  }
  it("preserves missing original bytes beside merged receipts, without reading live or external reference paths", async () => {
    const f = await fixture(), oldHash = hash(path.join(archive, "payload/xinying.sqlite3")), currentHash = hash(path.join(recent, "payload/xinying.sqlite3"));
    fs.writeFileSync(path.join(source, "assets/new/reference.png"), "live-source-is-not-the-selected-snapshot");
    expect(f.originals).toMatchObject({ scope: "additive-managed-originals-not-complete-restore", policy: "add-missing-no-overwrite", files: 3, conflicts: [], permitsActivation: false });
    expect(JSON.stringify(f.originals)).not.toContain("private-original-bytes"); expect(fs.existsSync(destination)).toBe(false);
    const result = await stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, control);
    for (const name of ["assets/new/reference.png", "outputs/new/original.mov", "ai-chat-attachments/new/audio.wav"]) expect(fs.readFileSync(path.join(destination, name), "utf8")).toBe("private-original-bytes");
    expect(fs.readFileSync(path.join(destination, "assets/retained.txt"), "utf8")).toBe("retained-backup-original");
    expect(result).toMatchObject({ permitsActivation: false, originals: { token: f.originals.token, files: 3, requiresFileReconciliation: true, requiresPermissionRevalidation: true, requiresPlatformRevalidation: true } });
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-originals.json"), "utf8"));
    expect(proof.intentSha256).toBe(hash(path.join(destination, "managed-recovery-originals-intent.json")));
    expect(proof.receiptsSha256).toBe(hash(path.join(destination, "managed-recovery-receipts.json")));
    expect(proof.database.sha256).toBe(hash(path.join(destination, "xinying.sqlite3")));
    expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(oldHash); expect(hash(path.join(recent, "payload/xinying.sqlite3"))).toBe(currentHash);
    expect(await inspectManagedDataBackup(archive, control)).toEqual(f.backup); expect(await inspectManagedDataBackup(recent, control)).toEqual(f.current);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it("preserves all nine original trees, empty directories and backup-only originals", async () => {
    const oldFile = file("assets/backup-only.txt", "backup-only"); const backup = await createManagedDataBackup(source, archive, control); fs.unlinkSync(oldFile);
    const roots = ["assets", "shared-media", "portraits", "job-snapshots", "outputs", "ai-chat-attachments", "ai-file-history", "ai-script-runs", "ai-workbench-backups"];
    for (const name of roots) file(`${name}/new/original.bin`, `bytes:${name}`);
    fs.mkdirSync(path.join(source, "portraits/empty"));
    const current = await createManagedDataBackup(source, recent, control), currentDb = new Sqlite(path.join(recent, "payload/xinying.sqlite3"), { readonly: true }); readers.push(currentDb);
    const parents = await compareManagedBackupReceiptParents(archive, backup.token, currentDb, control), originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    expect(originals).toMatchObject({ files: 9, backupOnly: 1, conflicts: [] });
    await stage(archive, destination, backup.token, recent, current.token, { backupLedgerToken: parents.backupLedgerToken, currentLedgerToken: parents.currentLedgerToken, parentToken: parents.token, originalsToken: originals.token }, control);
    for (const name of roots) expect(fs.readFileSync(path.join(destination, name, "new/original.bin"), "utf8")).toBe(`bytes:${name}`);
    expect(fs.statSync(path.join(destination, "portraits/empty")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(destination, "assets/backup-only.txt"), "utf8")).toBe("backup-only");
  });
  it.each(["backup", "current", "originals", "parents", "receipts"])("rejects stale %s selection before creating a destination", async which => {
    const f = await fixture(), selected = { ...f.selection };
    if (which === "originals") selected.originalsToken = "0".repeat(64);
    if (which === "parents") selected.parentToken = "0".repeat(64);
    if (which === "receipts") selected.currentLedgerToken = "0".repeat(64);
    await expect(stage(archive, destination, which === "backup" ? "0".repeat(64) : f.backup.token,
      recent, which === "current" ? "0".repeat(64) : f.current.token, selected, control)).rejects.toThrow(/选定|版本|标识/);
    expect(fs.existsSync(destination)).toBe(false);
  });
  it.each(["contents", "type", "case", "unicode"])("reports %s conflicts and refuses to overwrite either version", async scenario => {
    const initialName = scenario === "unicode" ? "assets/caf\u00e9.txt" : "assets/same.txt";
    const original = file(initialName, "old-private-bytes"), backup = await createManagedDataBackup(source, archive, control);
    if (scenario === "contents") fs.writeFileSync(original, "new-private-bytes");
    if (scenario === "type") { fs.unlinkSync(original); fs.mkdirSync(original); }
    if (scenario === "case") fs.renameSync(original, path.join(source, "assets/SAME.txt"));
    if (scenario === "unicode") fs.renameSync(original, path.join(source, "assets/cafe\u0301.txt"));
    const current = await createManagedDataBackup(source, recent, control), preview = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    expect(preview.conflicts.length).toBeGreaterThan(0); expect(JSON.stringify(preview)).not.toContain("private-bytes");
    await expect(stage(archive, destination, backup.token, recent, current.token,
      { originalsToken: preview.token, backupLedgerToken: "0".repeat(64), currentLedgerToken: "0".repeat(64) }, control)).rejects.toThrow(/冲突/);
    expect(fs.existsSync(destination)).toBe(false); expect(fs.readFileSync(path.join(archive, "payload", initialName), "utf8")).toBe("old-private-bytes");
  });
  it("does not append new engine sessions, Skill code or workspace files under an originals claim", async () => {
    const backup = await createManagedDataBackup(source, archive, control);
    file("ai-director/engine/sessions/new/thread.jsonl"); file("ai-director/engine/skills/new/SKILL.md"); file("ai-director/workspace/new.txt");
    const current = await createManagedDataBackup(source, recent, control), preview = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    expect(preview.files).toBe(0); expect(preview.excludedCurrentEntries).toBeGreaterThan(0); expect(preview.requiresEngineReconciliation).toBe(true);
  });
  it.each(["source-change", "cancel", "candidate-change"])("retains the held candidate without a successful completion after %s during append", async scenario => {
    const f = await fixture(); let changed = false;
    await expect(stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, { ...control, progress: state => {
      if (changed || state.phase !== "copy" || !fs.existsSync(path.join(destination, "managed-recovery-originals-intent.json"))) return;
      changed = true;
      if (scenario === "cancel") throw Error("synthetic original cancellation");
      if (scenario === "source-change") fs.appendFileSync(path.join(recent, "payload/assets/new/reference.png"), "changed");
      if (scenario === "candidate-change") fs.appendFileSync(path.join(destination, "assets/retained.txt"), "changed");
    } })).rejects.toThrow(/cancellation|变化|不一致/);
    expect(changed).toBe(true); expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
    expect(fs.existsSync(path.join(destination, "managed-recovery-originals.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it("never merges into an existing destination", async () => {
    const f = await fixture(); fs.mkdirSync(destination); fs.writeFileSync(path.join(destination, "keep.txt"), "keep");
    await expect(stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, control)).rejects.toThrow(/不能合并或覆盖/);
    expect(fs.readFileSync(path.join(destination, "keep.txt"), "utf8")).toBe("keep");
  });
  it("also excludes the newer snapshot's original profile when it differs from the older profile", async () => {
    const backup = await createManagedDataBackup(source, archive, control), otherSource = path.join(root, "other-source");
    const otherDb = new XinyingDatabase(createAppPaths(otherSource).databasePath);
    let current;
    try { current = await createManagedDataBackup(otherSource, recent, control); } finally { otherDb.close(); }
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control), unsafe = path.join(otherSource, "new-recovery");
    await expect(stage(archive, unsafe, backup.token, recent, current.token,
      { backupLedgerToken: "0".repeat(64), currentLedgerToken: "0".repeat(64), originalsToken: originals.token }, control)).rejects.toThrow(/原资料目录之外/);
    expect(fs.existsSync(unsafe)).toBe(false);
  });
  it("waits for a cancelled chunked append to close before returning and leaves it held", async () => {
    const f = await fixture();
    // Create a fresh selected archive with a multi-chunk original, without
    // replacing any existing snapshot or giving its path filesystem authority.
    file("outputs/large.mov", "x".repeat(2 * 1024 * 1024));
    const largeArchive = path.join(root, "large-archive"), current = await createManagedDataBackup(source, largeArchive, control);
    const originals = await compareManagedBackupOriginals(archive, f.backup.token, largeArchive, current.token, control); let cancelled = false;
    await expect(stage(archive, destination, f.backup.token, largeArchive, current.token, { ...f.selection, originalsToken: originals.token }, { ...control, assertIdle() {
      const partial = path.join(destination, "outputs/large.mov");
      if (!cancelled && fs.existsSync(partial) && fs.statSync(partial).size > 0 && fs.statSync(partial).size < 2 * 1024 * 1024) { cancelled = true; abort.abort(Error("synthetic mid-chunk cancellation")); }
    } })).rejects.toThrow(/mid-chunk/);
    expect(cancelled).toBe(true); expect(fs.existsSync(path.join(destination, "managed-recovery-originals.json"))).toBe(false);
    const descriptor = fs.openSync(path.join(destination, "outputs/large.mov"), "r+"); fs.closeSync(descriptor);
    expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
  });
  it("does not treat an existing completion file as success after a late candidate change", async () => {
    const f = await fixture(); let changed = false;
    await expect(stage(archive, destination, f.backup.token, recent, f.current.token, f.selection, { ...control, assertIdle() {
      if (changed || !fs.existsSync(path.join(destination, "managed-recovery-originals.json"))) return;
      changed = true; fs.appendFileSync(path.join(destination, "assets/new/reference.png"), "late-change");
    } })).rejects.toThrow(/变化|不一致/);
    expect(changed).toBe(true); expect(fs.existsSync(path.join(destination, "managed-recovery-originals.json"))).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
});
