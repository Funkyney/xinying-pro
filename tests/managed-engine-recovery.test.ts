import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiRuntime } from "../src/main/ai/runtime";
import { createManagedDataBackup, inspectManagedDataBackup, stageManagedDataRecoveryWithReboundEngine, type ManagedBackupControl } from "../src/main/managed-data-backup";
import { rebindManagedEngineRollouts } from "../src/main/managed-engine-recovery";
import { AI_MODEL } from "../src/shared/ai-contracts";

const id = "12345678-1234-1234-1234-123456789abc", rollout = "ai-director/engine/sessions/2026/fixture.jsonl";
const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
describe("new held private-engine recovery, not restore activation", () => {
  let root: string, source: string, archive: string, target: string, app: XinyingDatabase, state: Sqlite.Database, history: Sqlite.Database;
  let control: ManagedBackupControl;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-engine-recovery-unit-"));
    source = path.join(root, "source"); archive = path.join(root, "archive"); target = path.join(root, "held-candidate");
    fs.mkdirSync(source);
    app = new XinyingDatabase(path.join(source, "xinying.sqlite3"));
    fs.mkdirSync(path.dirname(path.join(source, rollout)), { recursive: true });
    fs.writeFileSync(path.join(source, rollout), JSON.stringify({ type: "session_meta", payload: { id, model_provider: "xinying_pro" } }) + "\nDO_NOT_REWRITE_ROLLOUT\n");
    const engine = path.join(source, "ai-director/engine");
    state = new Sqlite(path.join(engine, "state_5.sqlite")); state.pragma("journal_mode = WAL");
    state.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,rollout_path TEXT,history_mode TEXT,model_provider TEXT,model TEXT,cwd TEXT); CREATE TABLE unknown_evidence (bytes BLOB, value INTEGER); INSERT INTO unknown_evidence VALUES (x'0001ff',9007199254740993)");
    state.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?)").run(id, path.join(source, rollout), "paginated", "xinying_pro", AI_MODEL, "historical-cwd-must-not-change");
    history = new Sqlite(path.join(engine, "thread_history_1.sqlite")); history.pragma("journal_mode = WAL");
    history.exec("CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT); CREATE TABLE thread_items(thread_id TEXT,item_json TEXT); CREATE TABLE thread_history_projection_state(thread_id TEXT,next_rollout_ordinal INTEGER)");
    history.prepare("INSERT INTO thread_turns VALUES (?,?,?)").run(id, "turn-1", "completed");
    history.prepare("INSERT INTO thread_items VALUES (?,?)").run(id, '{"historical text":"keep original"}');
    history.prepare("INSERT INTO thread_history_projection_state VALUES (?,?)").run(id, 10);
    control = { signal: new AbortController().signal, assertIdle() {} };
  });
  afterEach(() => { vi.restoreAllMocks(); if (state?.open) state.close(); if (history?.open) history.close(); if (app?.db.open) app.close(); });
  // Keep each fresh synthetic directory and any failed candidate for diagnosis.
  const stage = async () => { const backup = await createManagedDataBackup(source, archive, control); return { backup, result: await stageManagedDataRecoveryWithReboundEngine(archive, target, backup.token, control) }; };

  it("includes committed paginated WAL history, changes only rollout_path, and leaves app receipts, schema, unknown BLOB/bigint data and JSONL unchanged", async () => {
    app.db.exec("CREATE TABLE fixture_receipts(id TEXT,status TEXT); INSERT INTO fixture_receipts VALUES ('paid','unknown')");
    const beforeRollout = hash(path.join(source, rollout)), beforeState = state.prepare("SELECT * FROM threads").get();
    const { backup, result } = await stage();
    expect(result).toMatchObject({ permitsActivation: false, activation: "review-required-no-replay", engineRecovery: { otherDatabaseValuesPreserved: true, changes: [{ threadId: id, relativePath: rollout }] } });
    expect(backup.unrecognized).not.toContain("ai-director/engine/thread_history_1.sqlite");
    const manifest = JSON.parse(fs.readFileSync(path.join(archive, "manifest.json"), "utf8"));
    expect(manifest.entries.some((entry: any) => entry.path === "ai-director/engine/thread_history_1.sqlite-wal")).toBe(true);
    expect(hash(path.join(target, "xinying.sqlite3"))).toBe(hash(path.join(archive, "payload/xinying.sqlite3")));
    expect(hash(path.join(target, rollout))).toBe(beforeRollout);
    expect(state.prepare("SELECT * FROM threads").get()).toEqual(beforeState);
    for (const database of result.engineRecovery.databases) {
      const copy = new Sqlite(path.join(target, database.path), { readonly: true, fileMustExist: true });
      try {
        expect(copy.pragma("journal_mode", { simple: true })).toBe("delete"); expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
        if (database.path.includes("state_5")) {
          expect(copy.prepare("SELECT * FROM threads").get()).toEqual({ ...(beforeState as object), rollout_path: path.join(target, rollout) });
          expect(copy.prepare("SELECT * FROM unknown_evidence").safeIntegers(true).get()).toEqual({ bytes: Buffer.from([0, 1, 255]), value: 9007199254740993n });
        } else expect(copy.prepare("SELECT item_json FROM thread_items").get()).toEqual({ item_json: '{"historical text":"keep original"}' });
      } finally { copy.close(); }
      expect(fs.existsSync(path.join(target, `${database.path}-wal`))).toBe(false);
      expect(fs.existsSync(path.join(target, `${database.path}-shm`))).toBe(false);
    }
    expect(await inspectManagedDataBackup(archive, control)).toEqual(backup);
    expect(() => new XinyingDatabase(path.join(target, "xinying.sqlite3"))).toThrow(/待核对/);
    const binary = vi.fn(() => "must-not-launch");
    expect(() => new AiRuntime(path.join(target, "ai-director"), binary).launch({ baseUrl: "http://127.0.0.1:9/v1", token: "fixture" })).toThrow(/待核对/);
    expect(binary).not.toHaveBeenCalled();
  });

  it.each(["model", "provider", "outside", "missing-rollout", "wrong-rollout-id", "missing-history", "unknown-version"])("keeps %s recovery held, without a completion record or source edits", async scenario => {
    if (scenario === "model") state.prepare("UPDATE threads SET model=?").run("not-the-requested-model");
    if (scenario === "provider") state.prepare("UPDATE threads SET model_provider=?").run("another-provider");
    if (scenario === "outside") state.prepare("UPDATE threads SET rollout_path=?").run(path.join(root, "external-secret.jsonl"));
    if (scenario === "missing-rollout") { const kept = path.join(root, "retained-rollout.jsonl"); fs.renameSync(path.join(source, rollout), kept); }
    if (scenario === "wrong-rollout-id") fs.writeFileSync(path.join(source, rollout), JSON.stringify({ type: "session_meta", payload: { id: "other-thread", model_provider: "xinying_pro" } }) + "\n");
    if (scenario === "missing-history") { history.close(); const engine = path.join(source, "ai-director/engine"); fs.renameSync(path.join(engine, "thread_history_1.sqlite"), path.join(root, "retained-history.sqlite")); }
    if (scenario === "unknown-version") { state.close(); const engine = path.join(source, "ai-director/engine"); fs.renameSync(path.join(engine, "state_5.sqlite"), path.join(engine, "state_6.sqlite")); }
    const backup = await createManagedDataBackup(source, archive, control), appHash = hash(path.join(archive, "payload/xinying.sqlite3"));
    await expect(stageManagedDataRecoveryWithReboundEngine(archive, target, backup.token, control)).rejects.toThrow(/私有引擎恢复/);
    expect(fs.existsSync(path.join(target, "managed-recovery-hold.json"))).toBe(true);
    expect(fs.existsSync(path.join(target, "managed-recovery-engine.json"))).toBe(false);
    expect(hash(path.join(target, "xinying.sqlite3"))).toBe(appHash);
    expect(await inspectManagedDataBackup(archive, control)).toEqual(backup);
  });

  it.each(["new-trigger", "known-name-modified-body"])("rejects %s before changing any indexed path", async scenario => {
    const name = scenario === "new-trigger" ? "evil_rollout_update" : "threads_created_at_ms_after_insert";
    state.exec(`CREATE TRIGGER ${name} AFTER UPDATE OF rollout_path ON threads BEGIN UPDATE threads SET model='changed'; END`);
    const backup = await createManagedDataBackup(source, archive, control);
    await expect(stageManagedDataRecoveryWithReboundEngine(archive, target, backup.token, control)).rejects.toThrow(/私有引擎恢复/);
    expect(state.prepare("SELECT model FROM threads").get()).toEqual({ model: AI_MODEL });
    expect(fs.existsSync(path.join(target, "managed-recovery-engine.json"))).toBe(false);
  });

  it("accepts only the exact harmless bundled trigger body and preserves it", async () => {
    state.exec("ALTER TABLE threads ADD COLUMN created_at INTEGER; ALTER TABLE threads ADD COLUMN created_at_ms INTEGER; CREATE TRIGGER threads_created_at_ms_after_insert AFTER INSERT ON threads WHEN NEW.created_at_ms IS NULL BEGIN UPDATE threads SET created_at_ms = NEW.created_at * 1000 WHERE id = NEW.id; END");
    const { result } = await stage(); expect(result.engineRecovery.changes).toHaveLength(1);
    const copy = new Sqlite(path.join(target, "ai-director/engine/state_5.sqlite"), { readonly: true, fileMustExist: true });
    try { expect(copy.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger'").all()).toEqual(state.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger'").all()); } finally { copy.close(); }
  });

  it("does not create a candidate for a stale selection or revoked lease", async () => {
    const backup = await createManagedDataBackup(source, archive, control);
    await expect(stageManagedDataRecoveryWithReboundEngine(archive, target, "0".repeat(64), control)).rejects.toThrow(/选定版本/);
    await expect(stageManagedDataRecoveryWithReboundEngine(archive, target, backup.token, { ...control, assertIdle() { throw Error("fixture lease revoked"); } })).rejects.toThrow(/lease revoked/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it("keeps cancellation after copying held, without claiming migration success", async () => {
    const backup = await createManagedDataBackup(source, archive, control), abort = new AbortController();
    await expect(stageManagedDataRecoveryWithReboundEngine(archive, target, backup.token, { ...control, signal: abort.signal, progress() { if (fs.existsSync(path.join(target, "managed-recovery-hold.json"))) abort.abort(Error("fixture cancelled")); } })).rejects.toThrow(/fixture cancelled/);
    expect(fs.existsSync(path.join(target, "managed-recovery-hold.json"))).toBe(true);
    expect(fs.existsSync(path.join(target, "managed-recovery-engine.json"))).toBe(false);
  });

  it("maps archived POSIX paths lexically without opening their old location", async () => {
    state.prepare("UPDATE threads SET rollout_path=?").run(`/not-present-old-machine/${rollout}`);
    const backup = await createManagedDataBackup(source, archive, control);
    const manifest = JSON.parse(fs.readFileSync(path.join(archive, "manifest.json"), "utf8"));
    const disposable = path.join(root, "disposable"); fs.cpSync(path.join(archive, "payload"), disposable, { recursive: true, force: false, errorOnExist: true });
    const result = rebindManagedEngineRollouts(disposable, "/not-present-old-machine", manifest.entries, () => {});
    expect(result.changes).toEqual([{ database: "ai-director/engine/state_5.sqlite", threadId: id, relativePath: rollout }]);
    expect(result.permitsActivation).toBe(false); expect(await inspectManagedDataBackup(archive, control)).toEqual(backup);
  });
});
