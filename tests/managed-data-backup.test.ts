import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { createManagedDataBackup, inspectManagedDataBackup, stageManagedDataRecovery, compareManagedBackupReceipts, type ManagedBackupControl } from "../src/main/managed-data-backup";
import { MANAGED_RECOVERY_HOLD } from "../src/core/recovery-hold";
import { captureRendererRecovery, RENDERER_RECOVERY_FILE } from "../src/shared/renderer-recovery";

describe("managed-file snapshots and fail-closed staged recovery", () => {
  let root: string, source: string, target: string, db: XinyingDatabase, abort: AbortController, control: ManagedBackupControl;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-managed-backup-")); source = path.join(root, "source"); target = path.join(root, "backup");
    db = new XinyingDatabase(createAppPaths(source).databasePath); abort = new AbortController(); control = { signal: abort.signal, assertIdle: () => undefined };
    db.db.exec("CREATE TABLE fixture_paid_receipts (id TEXT PRIMARY KEY, status TEXT); INSERT INTO fixture_paid_receipts VALUES ('paid-request','unknown')");
  });
  afterEach(() => {
    vi.restoreAllMocks(); if (db.db.open) db.close();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-managed-backup-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  function file(relative: string, contents = "synthetic local data") {
    const output = path.join(source, ...relative.split("/")); fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, contents); return output;
  }

  it("copies original attachments, skill versions, file history, owned results and WAL receipts, without scanning credentials", async () => {
    const originals = ["ai-chat-attachments/message/reference.png", "ai-file-history/history.txt", "ai-workbench-backups/snapshot/image.png", "ai-script-runs/run/script.py", "assets/project/reference.png", "outputs/original.mov",
      "ai-director/engine/skills/seedance-20/SKILL.md", "ai-director/engine/skills/seedance-20/.xinying-skill.json", "ai-director/skill-versions/seedance-20/version/SKILL.md", "ai-director/engine/sessions/year/thread.jsonl", "ai-director/workspace/notes.txt"];
    for (const relative of originals) file(relative, `original:${relative}`);
    file("ai-director/engine/auth.json", "do not read"); file("browser-profile/synthetic-credential", "do not read"); file("ai-director/profile/private", "do not read");
    fs.mkdirSync(path.join(source, "ai-director/engine/skills/seedance-20/empty"));
    const result = await createManagedDataBackup(source, target, control);
    expect(result.activation).toBe("review-required-no-replay"); expect(result.exclusions).toContain("renderer localStorage and unsaved UI drafts");
    for (const relative of originals) expect(fs.readFileSync(path.join(target, "payload", ...relative.split("/")), "utf8")).toBe(`original:${relative}`);
    expect(fs.existsSync(path.join(target, "payload/browser-profile"))).toBe(false); expect(fs.existsSync(path.join(target, "payload/ai-director/engine/auth.json"))).toBe(false);
    expect(fs.statSync(path.join(target, "payload/ai-director/engine/skills/seedance-20/empty")).isDirectory()).toBe(true);
    const snapshot = new Sqlite(path.join(target, "payload/xinying.sqlite3"), { readonly: true });
    try { expect(snapshot.prepare("SELECT * FROM fixture_paid_receipts").all()).toEqual([{ id: "paid-request", status: "unknown" }]); expect(snapshot.pragma("journal_mode", { simple: true })).toBe("delete"); } finally { snapshot.close(); }
    expect(fs.existsSync(path.join(target, "payload/xinying.sqlite3-wal"))).toBe(false); expect(fs.existsSync(path.join(target, "payload/xinying.sqlite3-shm"))).toBe(false);
    expect(db.db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(await inspectManagedDataBackup(target, control)).toEqual(result);
    expect(() => new XinyingDatabase(path.join(target, "payload/xinying.sqlite3"))).toThrow(/待核对/);
    expect(db.db.prepare("SELECT status FROM fixture_paid_receipts").get()).toEqual({ status: "unknown" });
  });

  it("supports older profiles with no AI directory and reports unrecognized files instead of copying them", async () => {
    file("unrecognized-user-note.txt", "must be reported, not silently copied");
    const result = await createManagedDataBackup(source, target, control);
    expect(result.unrecognized).toEqual(["unrecognized-user-note.txt"]);
    expect(fs.existsSync(path.join(target, "payload/unrecognized-user-note.txt"))).toBe(false);
  });

  it("never merges into an existing destination or writes a snapshot inside the source", async () => {
    fs.mkdirSync(target); fs.writeFileSync(path.join(target, "keep"), "existing");
    await expect(createManagedDataBackup(source, target, control)).rejects.toThrow(/不能合并或覆盖/);
    await expect(createManagedDataBackup(source, path.join(source, "nested"), control)).rejects.toThrow(/不能合并或覆盖/);
    expect(fs.readFileSync(path.join(target, "keep"), "utf8")).toBe("existing");
  });

  it("does not create a backup if the caller cannot hold an idle lease", async () => {
    await expect(createManagedDataBackup(source, target, { ...control, assertIdle: () => { throw Error("fixture active engine"); } })).rejects.toThrow(/active engine/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it.each(["source", "destination"])("rejects a canonical-parent alias for the %s before copying", async kind => {
    const canonical = path.join(root, "canonical-parent"), alias = path.join(root, "alias-parent");
    fs.mkdirSync(canonical); fs.mkdirSync(path.join(canonical, "data"));
    fs.symlinkSync(canonical, alias, process.platform === "win32" ? "junction" : "dir");
    await expect(createManagedDataBackup(kind === "source" ? path.join(alias, "data") : source,
      kind === "destination" ? path.join(alias, "backup") : target, control)).rejects.toThrow(/拒绝链接/);
    expect(fs.existsSync(target)).toBe(false); expect(fs.existsSync(path.join(canonical, "backup"))).toBe(false);
  });

  it("refuses symlinked owned data before reading its external target", async () => {
    const external = path.join(root, "external"); fs.mkdirSync(external); fs.writeFileSync(path.join(external, "private"), "not a backup source");
    fs.symlinkSync(external, path.join(source, "ai-chat-attachments"), process.platform === "win32" ? "junction" : "dir");
    await expect(createManagedDataBackup(source, target, control)).rejects.toThrow(/拒绝链接/);
    expect(fs.existsSync(target)).toBe(false); expect(fs.readFileSync(path.join(external, "private"), "utf8")).toBe("not a backup source");
  });

  it("rejects sensitive-named files inside included trees rather than silently excluding them", async () => {
    file("ai-director/engine/skills/fixture/.env", "do not read");
    await expect(createManagedDataBackup(source, target, control)).rejects.toThrow(/敏感命名/); expect(fs.existsSync(target)).toBe(false);
  });

  it("keeps a failed/cancelled destination blocked and does not publish a manifest", async () => {
    file("ai-chat-attachments/message/large.bin", "test".repeat(300_000));
    await expect(createManagedDataBackup(source, target, { ...control, progress: state => { if (state.phase === "copy") abort.abort(Error("fixture cancellation")); } })).rejects.toThrow(/fixture cancellation/);
    expect(fs.existsSync(path.join(target, "payload", MANAGED_RECOVERY_HOLD))).toBe(true); expect(fs.existsSync(path.join(target, "manifest.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(target, "payload/xinying.sqlite3"))).toThrow(/待核对/);
  });

  it("stages into a held new directory without overwriting newer paid receipts or renewing approvals", async () => {
    file("ai-chat-attachments/message/reference.png", "original image"); file("ai-director/engine/skills/example/SKILL.md", "original skill");
    const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "recovery");
    db.db.exec("UPDATE fixture_paid_receipts SET status = 'completed'; INSERT INTO fixture_paid_receipts VALUES ('newer-request', 'unknown')");
    let observedDatabase = false;
    const staged = await stageManagedDataRecovery(target, recovery, backup.token, { ...control, assertIdle: () => {
      if (fs.existsSync(path.join(recovery, "xinying.sqlite3"))) { observedDatabase = true; expect(fs.existsSync(path.join(recovery, MANAGED_RECOVERY_HOLD))).toBe(true); }
    } });
    expect(observedDatabase).toBe(true); expect(staged).toMatchObject({ backupId: backup.id, manifestToken: backup.token, activation: "review-required-no-replay", scope: "managed-state-not-complete-app", files: backup.files, bytes: backup.bytes });
    expect(fs.readFileSync(path.join(recovery, "ai-chat-attachments/message/reference.png"), "utf8")).toBe("original image");
    expect(fs.readFileSync(path.join(recovery, "ai-director/engine/skills/example/SKILL.md"), "utf8")).toBe("original skill");
    expect(() => new XinyingDatabase(path.join(recovery, "xinying.sqlite3"))).toThrow(/待核对/);
    const recovered = new Sqlite(path.join(recovery, "xinying.sqlite3"), { readonly: true });
    try { expect(recovered.prepare("SELECT * FROM fixture_paid_receipts").all()).toEqual([{ id: "paid-request", status: "unknown" }]); } finally { recovered.close(); }
    expect(db.db.prepare("SELECT * FROM fixture_paid_receipts ORDER BY id").all()).toEqual([{ id: "newer-request", status: "unknown" }, { id: "paid-request", status: "completed" }]);
    expect(await inspectManagedDataBackup(target, control)).toEqual(backup);
    expect(JSON.parse(fs.readFileSync(path.join(recovery, "managed-recovery-stage.json"), "utf8"))).toMatchObject({ format: "xinying-managed-recovery-stage", manifestToken: backup.token });
  });

  function changeManifest(change: (manifest: any) => void) {
    const file = path.join(target, "manifest.json"), value = JSON.parse(fs.readFileSync(file, "utf8")); change(value); fs.writeFileSync(file, JSON.stringify(value, null, 2));
  }

  it("compares a verified backup with the explicitly supplied current database, without sidecars or activation", async () => {
    const insert = db.db.prepare("INSERT INTO jobs (id, kind, status, parameters_json, created_at, updated_at) VALUES (?, 'generation', ?, ?, ?, ?)");
    insert.run("paid-job", "submitting", JSON.stringify({ officialAttempt: { state: "sending", contextRef: "private-context" } }), "2026-11-27T00:00:00.000Z", "2026-11-27T00:00:00.000Z");
    const backup = await createManagedDataBackup(source, target, control), snapshot = path.join(target, "payload/xinying.sqlite3"), before = createHash("sha256").update(fs.readFileSync(snapshot)).digest("hex");
    db.db.prepare("UPDATE jobs SET status = 'running', platform_task_id = 'official:501', parameters_json = ?, updated_at = ? WHERE id = 'paid-job'")
      .run(JSON.stringify({ officialReceipt: { taskId: 501, eventId: 502, projectId: "official-project", sessionId: "official-session" } }), "2026-11-28T00:00:00.000Z");
    const report = await compareManagedBackupReceipts(target, backup.token, db.db, control);
    expect(report).toMatchObject({ backupId: backup.id, manifestToken: backup.token, permitsActivation: false, requiresReceiptReview: true, counts: { changed: 1 },
      differences: [{ source: "jobs", recordId: "paid-job", kind: "changed", chronology: "current-timestamp-later" }] });
    expect(JSON.stringify(report)).not.toContain("private-context");
    expect(createHash("sha256").update(fs.readFileSync(snapshot)).digest("hex")).toBe(before);
    expect(fs.existsSync(`${snapshot}-wal`)).toBe(false); expect(fs.existsSync(`${snapshot}-shm`)).toBe(false);
    expect(() => new XinyingDatabase(snapshot)).toThrow(/待核对/);
    expect(db.db.prepare("SELECT status FROM jobs WHERE id = 'paid-job'").get()).toEqual({ status: "running" });
    expect(await inspectManagedDataBackup(target, control)).toEqual(backup);
  });

  it("rejects stale selection, cancellation, and current writes made during archive verification", async () => {
    const backup = await createManagedDataBackup(source, target, control);
    await expect(compareManagedBackupReceipts(target, "a".repeat(64), db.db, control)).rejects.toThrow(/选定版本/);
    let changed = false;
    await expect(compareManagedBackupReceipts(target, backup.token, db.db, { ...control, progress() {
      if (!changed) { changed = true; db.db.exec("INSERT INTO fixture_paid_receipts VALUES ('during-verify', 'unknown')"); }
    } })).rejects.toThrow(/现用数据库.*变化/);
    abort.abort(Error("fixture abort")); await expect(compareManagedBackupReceipts(target, backup.token, db.db, control)).rejects.toThrow(/fixture abort/);
    expect(fs.existsSync(path.join(target, "payload", MANAGED_RECOVERY_HOLD))).toBe(true);
  });

  it("rejects an external WAL commit during receipt reading even when its read transaction sees the old snapshot", async () => {
    const backup = await createManagedDataBackup(source, target, control), other = new Sqlite(db.db.name); let changed = false;
    try {
      await expect(compareManagedBackupReceipts(target, backup.token, db.db, { ...control, assertIdle() {
        if (db.db.inTransaction && !changed) { changed = true; other.exec("INSERT INTO fixture_paid_receipts VALUES ('external-commit', 'unknown')"); }
      } })).rejects.toThrow(/数据库.*变化/);
      expect(changed).toBe(true); expect(db.db.inTransaction).toBe(false);
    } finally { other.close(); }
  });
  function rehashEntry(relative: string) {
    const bytes = fs.readFileSync(path.join(target, "payload", ...relative.split("/")));
    changeManifest(manifest => {
      const entry = manifest.entries.find((entry: any) => entry.path === relative);
      manifest.bytes += bytes.length - entry.bytes; entry.bytes = bytes.length; entry.sha256 = createHash("sha256").update(bytes).digest("hex");
    });
  }

  it("creates and stages a v2 recovery archive without touching browser storage or activating its journal", async () => {
    const recovery = captureRendererRecovery({ length: 1, key: () => "xinying:studio-handoff-pending:v1:p", getItem: () => "opaque journal with original request id\r\n" });
    const backup = await createManagedDataBackup(source, target, { ...control, rendererRecovery: recovery });
    const manifest = JSON.parse(fs.readFileSync(path.join(target, "manifest.json"), "utf8")); expect(manifest.version).toBe(2);
    const archived = fs.readFileSync(path.join(target, "payload", RENDERER_RECOVERY_FILE), "utf8"); expect(JSON.parse(archived)).toEqual(recovery);
    expect(backup.exclusions).toContain("renderer storage outside selected recovery drafts; remembered consent and grants");
    expect(await inspectManagedDataBackup(target, control)).toEqual(backup);
    const staged = path.join(root, "staged-with-ui"); await stageManagedDataRecovery(target, staged, backup.token, control);
    expect(fs.readFileSync(path.join(staged, RENDERER_RECOVERY_FILE), "utf8")).toBe(archived);
    expect(() => new XinyingDatabase(path.join(staged, "xinying.sqlite3"))).toThrow(/待核对/);
    expect(db.db.prepare("SELECT status FROM fixture_paid_receipts").get()).toEqual({ status: "unknown" });
  });

  it("rejects out-of-scope recovery data even when an archive hash has been rewritten", async () => {
    const recovery = captureRendererRecovery({ length: 0, key: () => null, getItem: () => null });
    await createManagedDataBackup(source, target, { ...control, rendererRecovery: recovery });
    fs.writeFileSync(path.join(target, "payload", RENDERER_RECOVERY_FILE), JSON.stringify({ ...recovery, entries: [{ key: "xinying:portrait-compliance-v1", value: "confirmed" }] }));
    rehashEntry(RENDERER_RECOVERY_FILE);
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/界面恢复资料/);
    await expect(stageManagedDataRecovery(target, path.join(root, "bad-ui-recovery"), "a".repeat(64), control)).rejects.toThrow(/界面恢复资料/);
  });

  it("does not accept a missing recovery archive or a downgrade claiming it was excluded", async () => {
    const recovery = captureRendererRecovery({ length: 0, key: () => null, getItem: () => null });
    await createManagedDataBackup(source, target, { ...control, rendererRecovery: recovery });
    const original = fs.readFileSync(path.join(target, "manifest.json"), "utf8");
    changeManifest(manifest => { const entry = manifest.entries.find((item: any) => item.path === RENDERER_RECOVERY_FILE); manifest.bytes -= entry.bytes; manifest.entries = manifest.entries.filter((item: any) => item !== entry); });
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/缺少本次界面恢复资料/);
    fs.writeFileSync(path.join(target, "manifest.json"), original);
    changeManifest(manifest => { manifest.version = 1; manifest.exclusions[3] = "renderer localStorage and unsaved UI drafts"; });
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/超出声明/);
  });

  it("rejects invalid renderer data before creating a destination", async () => {
    await expect(createManagedDataBackup(source, target, { ...control, rendererRecovery: { entries: [] } as any })).rejects.toThrow(/界面恢复资料/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it("binds recovery to the selected manifest token and creates nothing for a changed selection", async () => {
    const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "recovery");
    changeManifest(manifest => { manifest.unrecognized.push("later-note.txt"); });
    expect((await inspectManagedDataBackup(target, control)).token).not.toBe(backup.token);
    await expect(stageManagedDataRecovery(target, recovery, backup.token, control)).rejects.toThrow(/选定版本/);
    expect(fs.existsSync(recovery)).toBe(false);
  });

  it("rejects existing, nested, original-profile and relative recovery destinations", async () => {
    const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "existing"); fs.mkdirSync(recovery); fs.writeFileSync(path.join(recovery, "keep"), "keep");
    for (const destination of [recovery, path.join(target, "nested"), path.join(source, "nested")]) await expect(stageManagedDataRecovery(target, destination, backup.token, control)).rejects.toThrow(/不能合并或覆盖/);
    await expect(stageManagedDataRecovery(target, "relative-path", backup.token, control)).rejects.toThrow(/绝对路径/);
    await expect(inspectManagedDataBackup("relative-path", control)).rejects.toThrow(/绝对路径/);
    expect(fs.readFileSync(path.join(recovery, "keep"), "utf8")).toBe("keep");
  });

  it("rejects damaged original bytes before creating a recovery destination", async () => {
    file("assets/reference.png", "original"); const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "recovery");
    fs.writeFileSync(path.join(target, "payload/assets/reference.png"), "tampered");
    await expect(stageManagedDataRecovery(target, recovery, backup.token, control)).rejects.toThrow(/哈希或大小/);
    expect(fs.existsSync(recovery)).toBe(false); expect(fs.readFileSync(path.join(source, "assets/reference.png"), "utf8")).toBe("original");
  });

  it.each(["../escape", "assets/../../escape", "assets/CON.txt", "assets/name?.txt", "assets/name:stream"]) ("rejects untrusted manifest traversal and nonportable path %s", async relative => {
    await createManagedDataBackup(source, target, control);
    changeManifest(manifest => { manifest.entries[0].path = relative; });
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow();
    expect(fs.existsSync(path.join(root, "escape"))).toBe(false);
  });

  it("rejects cross-platform case/Unicode aliases and a root-presence mismatch", async () => {
    file("assets/é.txt"); await createManagedDataBackup(source, target, control);
    const originalManifest = fs.readFileSync(path.join(target, "manifest.json"), "utf8");
    for (const alias of ["assets/É.txt", "assets/e\u0301.txt"]) {
      changeManifest(manifest => { const original = manifest.entries.find((entry: any) => entry.path === "assets/é.txt"); manifest.entries.push({ ...original, path: alias }); manifest.bytes += original.bytes; });
      await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/大小写冲突/);
      fs.writeFileSync(path.join(target, "manifest.json"), originalManifest);
    }
    changeManifest(manifest => { manifest.roots.find((root: any) => root.path === "assets").present = false; });
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/范围|存在性/);
  });

  it("rejects undeclared nested files and missing files", async () => {
    file("assets/keep.txt"); await createManagedDataBackup(source, target, control);
    const extra = path.join(target, "payload/assets/extra.txt"); fs.writeFileSync(extra, "extra");
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/额外文件/); fs.unlinkSync(extra);
    fs.unlinkSync(path.join(target, "payload/assets/keep.txt"));
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/缺失文件/);
  });

  it("rejects an extra top-level file", async () => {
    await createManagedDataBackup(source, target, control); fs.writeFileSync(path.join(target, "extra"), "extra");
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/额外顶层/);
  });

  it("rechecks earlier hashed files when a later verification step changes them", async () => {
    file("assets/a.txt", "original"); await createManagedDataBackup(source, target, control);
    const originalOpen = vi.spyOn(fs.promises, "open"), earlier = path.join(target, "payload/assets/a.txt"); let changed = false;
    await expect(inspectManagedDataBackup(target, { ...control, progress: state => {
      if (!changed && state.phase === "verify" && String(originalOpen.mock.calls.at(-1)?.[0]) === earlier) { changed = true; fs.writeFileSync(earlier, "modified"); }
    } })).rejects.toThrow(/备份期间变化/);
    expect(changed).toBe(true);
  });

  it("rejects a WAL-mode database header without creating sidecars, even with rewritten hashes", async () => {
    await createManagedDataBackup(source, target, control); const file = path.join(target, "payload/xinying.sqlite3"), contents = fs.readFileSync(file); contents[18] = 2; contents[19] = 2; fs.writeFileSync(file, contents); rehashEntry("xinying.sqlite3");
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/独立的SQLite/);
    expect(fs.existsSync(`${file}-wal`)).toBe(false); expect(fs.existsSync(`${file}-shm`)).toBe(false);
  });

  it("runs SQLite integrity verification even when a corrupt database has a matching manifest hash", async () => {
    await createManagedDataBackup(source, target, control); const file = path.join(target, "payload/xinying.sqlite3");
    fs.truncateSync(file, 100); rehashEntry("xinying.sqlite3");
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/malformed|database|完整性|SQLite/);
  });

  it("does not follow a replaced archive directory outside the verified payload", async () => {
    file("assets/reference.txt"); const backup = await createManagedDataBackup(source, target, control), outside = path.join(root, "outside"); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, "private"), "private");
    // Move only this synthetic fixture's explicit owned directory; never touch
    // an installed or computed user-data location.
    fs.renameSync(path.join(target, "payload/assets"), path.join(root, "saved-assets"));
    fs.symlinkSync(outside, path.join(target, "payload/assets"), process.platform === "win32" ? "junction" : "dir");
    const recovery = path.join(root, "recovery");
    await expect(stageManagedDataRecovery(target, recovery, backup.token, control)).rejects.toThrow(/拒绝链接/);
    expect(fs.existsSync(recovery)).toBe(false); expect(fs.readFileSync(path.join(outside, "private"), "utf8")).toBe("private");
  });

  it("rejects an invalid or oversized recovery hold even with rewritten hashes", async () => {
    await createManagedDataBackup(source, target, control); const file = path.join(target, "payload", MANAGED_RECOVERY_HOLD), original = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, " ".repeat(5000)); rehashEntry(MANAGED_RECOVERY_HOLD);
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/门禁过大/);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(original), backupId: "00000000-0000-4000-8000-000000000000" })); rehashEntry(MANAGED_RECOVERY_HOLD);
    await expect(inspectManagedDataBackup(target, control)).rejects.toThrow(/门禁与备份不一致/);
    expect(() => new XinyingDatabase(path.join(target, "payload/xinying.sqlite3"))).toThrow(/待核对/);
  });

  it("detects concurrent database writes and never publishes a manifest", async () => {
    file("assets/reference.txt"); let changed = false;
    await expect(createManagedDataBackup(source, target, { ...control, progress: state => {
      if (!changed && state.phase === "copy") { changed = true; db.db.exec("UPDATE fixture_paid_receipts SET status = 'completed'"); }
    } })).rejects.toThrow(/数据库有其他写入/);
    expect(fs.existsSync(path.join(target, "manifest.json"))).toBe(false); expect(db.db.prepare("SELECT status FROM fixture_paid_receipts").get()).toEqual({ status: "completed" });
  });

  it("detects changed source bytes and new top-level entries during the snapshot", async () => {
    const original = file("assets/reference.txt", "original"); let changed = false;
    await expect(createManagedDataBackup(source, target, { ...control, progress: state => {
      if (!changed && state.phase === "copy") { changed = true; fs.writeFileSync(original, "modified"); }
    } })).rejects.toThrow(/备份期间变化/);
    expect(fs.existsSync(path.join(target, "manifest.json"))).toBe(false);
    const another = path.join(root, "another");
    await expect(createManagedDataBackup(source, another, { ...control, progress: state => { if (state.phase === "scan") file("new-unknown.txt"); } })).rejects.toThrow(/清单变化/);
    expect(fs.existsSync(path.join(another, "manifest.json"))).toBe(false);
  });

  it("refuses hard-linked source files", async () => {
    const original = file("assets/original.txt"), external = path.join(root, "linked.txt"); fs.linkSync(original, external);
    await expect(createManagedDataBackup(source, target, control)).rejects.toThrow(/拒绝链接/);
    expect(fs.readFileSync(external, "utf8")).toBe("synthetic local data"); expect(fs.existsSync(target)).toBe(false);
  });

  it("fails before creating a destination when disk capacity is insufficient", async () => {
    vi.spyOn(fs.promises, "statfs").mockResolvedValue({ bavail: 0n, bsize: 4096n } as any);
    await expect(createManagedDataBackup(source, target, control)).rejects.toThrow(/磁盘不足/); expect(fs.existsSync(target)).toBe(false);
  });

  it("keeps cancelled recovery held and leaves the original backup unchanged", async () => {
    file("assets/reference.txt"); const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "recovery");
    await expect(stageManagedDataRecovery(target, recovery, backup.token, { ...control, progress: state => { if (state.phase === "copy") abort.abort(Error("fixture recovery cancelled")); } })).rejects.toThrow(/recovery cancelled/);
    expect(fs.existsSync(path.join(recovery, MANAGED_RECOVERY_HOLD))).toBe(true); expect(fs.existsSync(path.join(recovery, "managed-recovery-stage.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(recovery, "xinying.sqlite3"))).toThrow(/待核对/);
    expect(await inspectManagedDataBackup(target, { ...control, signal: new AbortController().signal })).toEqual(backup);
  });

  it("does not complete staging if the verified archive changes while bytes are being copied", async () => {
    file("assets/reference.txt", "original"); const backup = await createManagedDataBackup(source, target, control), recovery = path.join(root, "recovery"); let changed = false;
    await expect(stageManagedDataRecovery(target, recovery, backup.token, { ...control, progress: state => {
      if (!changed && state.phase === "copy") { changed = true; fs.writeFileSync(path.join(target, "payload/assets/reference.txt"), "modified"); }
    } })).rejects.toThrow(/变化|不一致/);
    expect(changed).toBe(true); expect(fs.existsSync(path.join(recovery, MANAGED_RECOVERY_HOLD))).toBe(true); expect(fs.existsSync(path.join(recovery, "managed-recovery-stage.json"))).toBe(false);
    expect(fs.readFileSync(path.join(source, "assets/reference.txt"), "utf8")).toBe("original");
  });

  it("never enters credential trees through file-read helpers", async () => {
    const forbidden = [file("ai-director/engine/auth.json"), file("ai-director/engine/config.toml"), file("browser-profile/private"), file("ai-director/profile/private")];
    const opened = vi.spyOn(fs.promises, "open"), syncRead = vi.spyOn(fs, "readFileSync");
    await createManagedDataBackup(source, target, control);
    for (const file of forbidden) { expect(opened.mock.calls.some(call => String(call[0]) === file)).toBe(false); expect(syncRead.mock.calls.some(call => String(call[0]) === file)).toBe(false); }
  });
});
