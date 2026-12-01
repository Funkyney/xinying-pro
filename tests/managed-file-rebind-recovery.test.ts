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
import { createManagedDataBackup, inspectManagedDataBackup, previewManagedBackupFileReferences, stageManagedDataRecovery, stageManagedDataRecoveryWithReboundFiles, type ManagedBackupControl } from "../src/main/managed-data-backup";

const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
describe("selected snapshot to a new held copy with explicit current-file bindings", () => {
  let root: string, source: string, archive: string, destination: string, db: XinyingDatabase, control: ManagedBackupControl, abort: AbortController;
  const operations: Promise<unknown>[] = [], readers: Sqlite.Database[] = [];
  const stage = (...args: Parameters<typeof stageManagedDataRecoveryWithReboundFiles>) => { const result = stageManagedDataRecoveryWithReboundFiles(...args); operations.push(result); return result; };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-file-rebind-"));
    source = path.join(root, "source"); archive = path.join(root, "archive"); destination = path.join(root, "held");
    db = new XinyingDatabase(createAppPaths(source).databasePath);
    abort = new AbortController(); control = { assertIdle() {}, signal: abort.signal };
  });
  afterEach(async context => {
    abort.abort(Error("synthetic fixture finished")); await Promise.allSettled(operations.splice(0));
    for (const reader of readers.splice(0)) if (reader.open) reader.close(); if (db.db.open) db.close();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-file-rebind-/);
    if (context.task.result?.state === "fail") process.stderr.write(`Retained synthetic diagnostic directory: ${root}\n`);
    else fs.rmSync(root, { recursive: true, force: true });
  });
  async function fixture() {
    const asset = path.join(source, "assets/reference.png"), output = path.join(source, "outputs/original.mov"), now = new Date().toISOString();
    // Byte-only fixtures: no claim of real media decoding or platform acceptance.
    fs.writeFileSync(asset, "synthetic-reference-bytes"); fs.writeFileSync(output, "synthetic-original-video-bytes");
    db.db.prepare("INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)").run("project", "private-project", now, now);
    db.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("shared", "private-asset", asset, "image/png", fs.statSync(asset).size, hash(asset), now, now);
    db.db.prepare("INSERT INTO reference_assets (id,project_id,name,file_path,mime_type,file_size,position,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run("reference", "project", "private-reference", asset, "image/png", fs.statSync(asset).size, 0, hash(asset), now);
    db.db.prepare("INSERT INTO portrait_assets (id,name,file_path,mime_type,created_at,updated_at) VALUES (?,?,?,?,?,?)").run("portrait", "private-portrait", asset, "image/png", now, now);
    const references = JSON.stringify([{ filePath: asset, sha256: hash(asset), fileSize: fs.statSync(asset).size }]);
    db.db.prepare("INSERT INTO jobs (id,kind,project_id,status,output_path,references_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("paid-job", "generation", "project", "running", output, references, now, now);
    db.db.prepare("INSERT INTO platform_results (id,project_id,job_id,output_path,created_at,last_seen_at) VALUES (?,?,?,?,?,?)").run("result", "project", "paid-job", output, now, now);
    const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    const conversation = store.create("project").conversation;
    const data = JSON.parse((db.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id) as { data_json: string }).data_json);
    const conversationJson = JSON.stringify({ ...data, workspace: { root: path.join(source, "assets"), mode: "full-access", cloudAnalysis: true }, draft: "private-draft", draftAttachments: [{ path: asset }] });
    db.db.prepare("UPDATE ai_conversations SET data_json = ? WHERE id = ?").run(conversationJson, conversation.id);
    const backup = await createManagedDataBackup(source, archive, control), preview = await previewManagedBackupFileReferences(archive, backup.token, destination, control);
    const selected = { previewToken: preview.token, referenceTokens: preview.references.filter(item => item.disposition === "local-asset-rebind-review").map(item => item.selectionToken) };
    return { asset, output, references, conversationJson, conversation, backup, preview, selected };
  }
  it("updates four selected current paths only, binds proof to actual files, and remains held", async () => {
    const f = await fixture(), archiveDb = path.join(archive, "payload/xinying.sqlite3"), originalHash = hash(archiveDb);
    const result = await stage(archive, destination, f.backup.token, f.selected, control);
    expect(result).toMatchObject({ permitsActivation: false, fileRebind: { selected: 4, otherDatabaseValuesPreserved: true, requiresReceiptReview: true } });
    const reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true }); readers.push(reader);
    for (const table of ["shared_media_assets", "reference_assets", "portrait_assets"]) expect(reader.prepare(`SELECT file_path FROM ${table}`).get()).toEqual({ file_path: path.join(destination, "assets/reference.png") });
    expect(reader.prepare("SELECT output_path FROM platform_results").get()).toEqual({ output_path: path.join(destination, "outputs/original.mov") });
    expect(reader.prepare("SELECT output_path,references_json FROM jobs").get()).toEqual({ output_path: f.output, references_json: f.references });
    expect(reader.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(f.conversation.id)).toEqual({ data_json: f.conversationJson });
    expect(reader.pragma("integrity_check", { simple: true })).toBe("ok"); expect(reader.pragma("foreign_key_check")).toEqual([]);
    for (const name of ["assets/reference.png", "outputs/original.mov"]) expect(hash(path.join(destination, name))).toBe(hash(path.join(archive, "payload", name)));
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-file-rebind.json"), "utf8"));
    expect(proof.database.sha256).toBe(hash(path.join(destination, "xinying.sqlite3"))); expect(proof.database.sha256).toBe(result.databaseSha256);
    expect(proof.intentSha256).toBe(hash(path.join(destination, "managed-recovery-file-rebind-intent.json")));
    expect(proof.stagingSha256).toBe(hash(path.join(destination, "managed-recovery-stage.json")));
    expect(proof.fileRebind).toEqual(result.fileRebind); expect(proof.permitsActivation).toBe(false);
    expect(hash(archiveDb)).toBe(originalHash); expect(await inspectManagedDataBackup(archive, control)).toEqual(f.backup);
    for (const suffix of ["-wal", "-shm", "-journal"]) expect(fs.existsSync(path.join(destination, `xinying.sqlite3${suffix}`))).toBe(false);
    expect(fs.existsSync(path.join(destination, MANAGED_RECOVERY_HOLD))).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
    for (const value of [f.asset, "private-project", "private-asset", "private-draft", "full-access"]) expect(JSON.stringify(result)).not.toContain(value);
  });
  it("does not read missing old originals, or incorporate later live changes", async () => {
    const f = await fixture(); fs.unlinkSync(f.asset); fs.writeFileSync(f.output, "later-live-version");
    db.db.prepare("UPDATE jobs SET status = 'needs-human' WHERE id = 'paid-job'").run();
    await stage(archive, destination, f.backup.token, f.selected, control);
    expect(fs.readFileSync(path.join(destination, "assets/reference.png"), "utf8")).toBe("synthetic-reference-bytes");
    expect(fs.readFileSync(path.join(destination, "outputs/original.mov"), "utf8")).toBe("synthetic-original-video-bytes");
    expect(fs.readFileSync(f.output, "utf8")).toBe("later-live-version");
    const reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true }); readers.push(reader);
    expect(reader.prepare("SELECT status FROM jobs").get()).toEqual({ status: "running" });
    expect(db.db.prepare("SELECT status FROM jobs").get()).toEqual({ status: "needs-human" });
  });
  it.each(["preview", "reference", "duplicate", "empty", "historical", "destination", "manifest"])("rejects stale or unsafe %s selection before mkdir", async kind => {
    const f = await fixture(), selected = { ...f.selected, referenceTokens: [...f.selected.referenceTokens] };
    if (kind === "preview") selected.previewToken = "0".repeat(64);
    if (kind === "reference") selected.referenceTokens = ["0".repeat(64)];
    if (kind === "duplicate") selected.referenceTokens.push(selected.referenceTokens[0]);
    if (kind === "empty") selected.referenceTokens = [];
    if (kind === "historical") selected.referenceTokens = [f.preview.references.find(item => item.source === "jobs")!.selectionToken];
    if (kind === "destination") destination = path.join(root, "different");
    await expect(stage(archive, destination, kind === "manifest" ? "0".repeat(64) : f.backup.token, selected, control)).rejects.toThrow();
    expect(fs.existsSync(destination)).toBe(false);
  });
  it("preserves an already existing destination without merging or overwriting", async () => {
    const f = await fixture(); fs.mkdirSync(destination); fs.writeFileSync(path.join(destination, "retained.txt"), "do-not-overwrite");
    await expect(stage(archive, destination, f.backup.token, f.selected, control)).rejects.toThrow(/新目录/);
    expect(fs.readdirSync(destination)).toEqual(["retained.txt"]); expect(fs.readFileSync(path.join(destination, "retained.txt"), "utf8")).toBe("do-not-overwrite");
  });
  it("does not accept a changed initial staging record as its trusted baseline", async () => {
    const f = await fixture(); let injected = false;
    await expect(stage(archive, destination, f.backup.token, f.selected, { ...control, assertIdle() {
      const record = path.join(destination, "managed-recovery-stage.json");
      if (injected || !fs.existsSync(record)) return; injected = true;
      const data = JSON.parse(fs.readFileSync(record, "utf8"));
      fs.writeFileSync(record, JSON.stringify({ ...data, manifestToken: "0".repeat(64) }));
    } })).rejects.toThrow();
    expect(injected).toBe(true); expect(fs.existsSync(path.join(destination, "managed-recovery-file-rebind.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it.each(["original", "database", "extra"])("plain staging rejects a late %s change after writing its record", async kind => {
    const f = await fixture(); let injected = false;
    const operation = stageManagedDataRecovery(archive, destination, f.backup.token, { ...control, assertIdle() {
      if (injected || !fs.existsSync(path.join(destination, "managed-recovery-stage.json"))) return;
      injected = true; fs.appendFileSync(path.join(destination, kind === "original" ? "assets/reference.png" : kind === "database" ? "xinying.sqlite3" : "unregistered.txt"), "synthetic-late-change");
    } }); operations.push(operation);
    await expect(operation).rejects.toThrow(); expect(injected).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it.each(["archive-file", "archive-db", "candidate-file", "hold", "intent", "stage-record", "cancel"])("keeps a failed %s candidate held without a completion record", async kind => {
    const f = await fixture(); let injected = false;
    await expect(stage(archive, destination, f.backup.token, f.selected, { ...control, assertIdle() {
      if (injected || !fs.existsSync(path.join(destination, "managed-recovery-file-rebind-intent.json"))) return;
      injected = true;
      if (kind === "cancel") { abort.abort(Error("synthetic rebind cancellation")); return; }
      const target = kind === "archive-file" ? path.join(archive, "payload/assets/reference.png") : kind === "archive-db" ? path.join(archive, "payload/xinying.sqlite3")
        : kind === "candidate-file" ? path.join(destination, "assets/reference.png") : kind === "hold" ? path.join(destination, MANAGED_RECOVERY_HOLD)
          : path.join(destination, kind === "intent" ? "managed-recovery-file-rebind-intent.json" : "managed-recovery-stage.json");
      fs.appendFileSync(target, "synthetic-unapproved-change");
    } })).rejects.toThrow();
    expect(injected).toBe(true); expect(fs.existsSync(path.join(destination, "managed-recovery-file-rebind.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it.each(["original", "database", "completion", "sidecar"])("rejects a late %s mutation even after the completion record exists", async kind => {
    const f = await fixture(); let injected = false;
    await expect(stage(archive, destination, f.backup.token, f.selected, { ...control, assertIdle() {
      if (injected || !fs.existsSync(path.join(destination, "managed-recovery-file-rebind.json"))) return;
      injected = true;
      const target = path.join(destination, kind === "original" ? "assets/reference.png" : kind === "completion" ? "managed-recovery-file-rebind.json" : kind === "sidecar" ? "xinying.sqlite3-wal" : "xinying.sqlite3");
      fs.appendFileSync(target, "synthetic-late-change");
    } })).rejects.toThrow();
    expect(injected).toBe(true); expect(fs.existsSync(path.join(destination, "managed-recovery-file-rebind.json"))).toBe(true);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
});
