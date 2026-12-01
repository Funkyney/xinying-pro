import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Sqlite from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { compareManagedBackupOriginals, compareManagedBackupReceiptParents, createManagedDataBackup, previewManagedOriginalConflictResolution,
  previewManagedMixedRecoveryFileReferences, stageManagedDataRecoveryWithCurrentOriginals, stageManagedMixedRecoveryWithReboundFiles,
  type ManagedBackupControl, type ManagedMixedRecoveryReferenceInput } from "../src/main/managed-data-backup";

const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
describe("explicit file choices in a fully verified held mixed recovery", () => {
  let root: string, source: string, archive: string, recent: string, held: string, destination: string, db: XinyingDatabase, abort: AbortController, control: ManagedBackupControl;
  const operations: Promise<unknown>[] = [], readers: Sqlite.Database[] = [];
  const stage = (...args: Parameters<typeof stageManagedMixedRecoveryWithReboundFiles>) => {
    const result = stageManagedMixedRecoveryWithReboundFiles(...args); operations.push(result); return result;
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-mixed-recovery-")); source = path.join(root, "source"); archive = path.join(root, "archive"); recent = path.join(root, "recent");
    held = path.join(root, "held"); destination = path.join(root, "rebound"); db = new XinyingDatabase(createAppPaths(source).databasePath);
    abort = new AbortController(); control = { assertIdle() {}, signal: abort.signal };
  });
  afterEach(async () => {
    abort.abort(Error("synthetic fixture finished")); await Promise.allSettled(operations.splice(0));
    vi.restoreAllMocks();
    for (const reader of readers.splice(0)) if (reader.open) reader.close(); if (db.db.open) db.close();
    // Preserve all synthetic diagnostic attempts. No source/fixture cleanup.
  });
  async function fixture(conflicts = true) {
    const image = path.join(source, "assets/image.png"), output = path.join(source, "outputs/original.mov"), now = new Date().toISOString();
    fs.writeFileSync(image, "old-image-bytes"); fs.writeFileSync(output, "old-result-bytes");
    db.db.prepare("INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)").run("project", "Private project", now, now);
    db.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("image", "Private image", image, "image/png", fs.statSync(image).size, hash(image), now, now);
    const references = JSON.stringify([{ filePath: image, sha256: hash(image), fileSize: fs.statSync(image).size }]);
    db.db.prepare("INSERT INTO jobs (id,kind,project_id,status,references_json,output_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("job", "generation", "project", "running", references, output, now, now);
    db.db.prepare("INSERT INTO platform_results (id,project_id,job_id,output_path,created_at,last_seen_at) VALUES (?,?,?,?,?,?)").run("result", "project", "job", output, now, now);
    const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    const conversation = store.create("project").conversation;
    const oldData = JSON.parse((db.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id) as { data_json: string }).data_json);
    const conversationRaw = JSON.stringify({ ...oldData, draft: "private-draft", workspace: { root: path.join(source, "assets"), mode: "full-access", cloudAnalysis: true }, draftAttachments: [{ path: image }] });
    db.db.prepare("UPDATE ai_conversations SET data_json = ? WHERE id = ?").run(conversationRaw, conversation.id);
    const backup = await createManagedDataBackup(source, archive, control);
    if (conflicts) { fs.writeFileSync(image, "new-image-bytes"); fs.writeFileSync(output, "new-result-bytes"); }
    fs.writeFileSync(path.join(source, "outputs/added.txt"), "new-unrelated-original");
    const current = await createManagedDataBackup(source, recent, control), currentDb = new Sqlite(path.join(recent, "payload/xinying.sqlite3"), { readonly: true });
    let parents;
    try { parents = await compareManagedBackupReceiptParents(archive, backup.token, currentDb, control); } finally { currentDb.close(); }
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    const resolution = conflicts ? await previewManagedOriginalConflictResolution(archive, backup.token, recent, current.token, control) : undefined;
    const staged = await stageManagedDataRecoveryWithCurrentOriginals(archive, held, backup.token, recent, current.token,
      { originalsToken: originals.token, ...(resolution ? { conflictResolutionToken: resolution.token } : {}), backupLedgerToken: parents.backupLedgerToken, currentLedgerToken: parents.currentLedgerToken, parentToken: parents.token }, control);
    const input: ManagedMixedRecoveryReferenceInput = { directory: archive, manifestToken: backup.token, currentDirectory: recent, currentManifestToken: current.token,
      candidateDirectory: held, candidateToken: staged.candidateToken, destination };
    const preview = await previewManagedMixedRecoveryFileReferences(input, control);
    const shared = preview.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "backup")!;
    const result = preview.references.find(item => item.source === "platform_results" && item.origin.kind === "current")!;
    return { image, output, references, conversationRaw, conversation, backup, current, staged, input, preview, shared, result,
      selection: { previewToken: preview.token, referenceTokens: [shared.selectionToken, result.selectionToken] } };
  }
  it.each([true, false])("copies and rebinds exact selected alternatives with conflicts=%s without changing the source or paid history", async conflicts => {
    const f = await fixture(conflicts), sourceHash = hash(path.join(held, "xinying.sqlite3")), backupHash = hash(path.join(archive, "payload/xinying.sqlite3"));
    expect(fs.existsSync(destination)).toBe(false); expect(f.preview.candidateVerified).toBe(false); expect(f.preview.permitsActivation).toBe(false);
    fs.writeFileSync(f.image, "unselected-live-change");
    const result = await stage(f.input, f.selection, control);
    expect(result.fileRebind).toMatchObject({ selected: 2, unchangedReferences: f.preview.uniqueReferences - 2, otherDatabaseValuesPreserved: true, permitsActivation: false });
    const reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true }); readers.push(reader);
    expect(reader.prepare("SELECT file_path FROM shared_media_assets").get()).toEqual({ file_path: f.shared.proposedPath });
    expect(reader.prepare("SELECT output_path FROM platform_results").get()).toEqual({ output_path: f.result.proposedPath });
    expect(fs.readFileSync(f.shared.proposedPath!, "utf8")).toBe("old-image-bytes"); expect(fs.readFileSync(f.result.proposedPath!, "utf8")).toBe(conflicts ? "new-result-bytes" : "old-result-bytes");
    expect(reader.prepare("SELECT references_json,output_path FROM jobs").get()).toEqual({ references_json: f.references, output_path: f.output });
    expect(reader.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(f.conversation.id)).toEqual({ data_json: f.conversationRaw });
    expect(reader.pragma("foreign_key_check")).toEqual([]); expect(reader.pragma("integrity_check", { simple: true })).toBe("ok");
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-file-rebind.json"), "utf8"));
    const evidence = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-source-originals.json"), "utf8"));
    expect(evidence.sourceCandidateToken).toBe(f.staged.candidateToken); expect(evidence.selectedReferences.map((item: { origin: { kind: string } }) => item.origin.kind)).toEqual(["backup", "current"]);
    expect(proof.sourceEvidenceSha256).toBe(hash(path.join(destination, "managed-recovery-source-originals.json"))); expect(proof.database.sha256).toBe(hash(path.join(destination, "xinying.sqlite3")));
    expect(hash(path.join(held, "xinying.sqlite3"))).toBe(sourceHash); expect(hash(path.join(archive, "payload/xinying.sqlite3"))).toBe(backupHash);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
    expect(JSON.stringify(result)).not.toContain("private-draft"); expect(JSON.stringify(f.preview)).not.toContain(source);
  });
  it.each(["preview", "reference", "both-versions", "hash-mismatch", "history", "grant", "destination", "candidate-token"])("rejects unsafe or stale %s choices before creating a new candidate", async kind => {
    const f = await fixture(), selected = { ...f.selection, referenceTokens: [...f.selection.referenceTokens] }, input = { ...f.input };
    if (kind === "preview") selected.previewToken = "0".repeat(64);
    if (kind === "reference") selected.referenceTokens = ["0".repeat(64)];
    if (kind === "both-versions") selected.referenceTokens = f.preview.references.filter(item => item.source === "platform_results").map(item => item.selectionToken);
    if (kind === "hash-mismatch") selected.referenceTokens = [f.preview.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "current")!.selectionToken];
    if (kind === "history") selected.referenceTokens = [f.preview.references.find(item => item.source === "jobs")!.selectionToken];
    if (kind === "grant") selected.referenceTokens = [f.preview.references.find(item => item.disposition === "reauthorize-workspace")!.selectionToken];
    if (kind === "destination") input.destination = path.join(root, "different-new-candidate");
    if (kind === "candidate-token") input.candidateToken = "0".repeat(64);
    await expect(stage(input, selected, control)).rejects.toThrow(); expect(fs.existsSync(input.destination)).toBe(false);
  });
  it.each(["original", "database", "completion", "staging", "mapping", "extra"])("fully rechecks a changed %s in the held source", async kind => {
    const f = await fixture(), changed = kind === "original" ? "assets/image.png" : kind === "database" ? "xinying.sqlite3" : kind === "completion" ? "managed-recovery-originals.json"
      : kind === "staging" ? "managed-recovery-stage.json" : kind === "mapping" ? "managed-recovery-original-mappings.json" : "unregistered.txt";
    fs.appendFileSync(path.join(held, changed), "synthetic-change");
    await expect(stage(f.input, f.selection, control)).rejects.toThrow(); expect(fs.existsSync(destination)).toBe(false);
  });
  it.each(["source-evidence", "cancel", "completed-original"])("leaves a failed new %s candidate held, without mutating the selected source", async kind => {
    const f = await fixture(), originalHash = hash(path.join(held, "xinying.sqlite3")); let injected = false;
    await expect(stage(f.input, f.selection, { ...control, assertIdle() {
      const proof = path.join(destination, kind === "completed-original" ? "managed-recovery-file-rebind.json" : "managed-recovery-source-originals.json");
      if (injected || !fs.existsSync(proof)) return; injected = true;
      if (kind === "cancel") abort.abort(Error("synthetic mixed cancellation"));
      else fs.appendFileSync(kind === "source-evidence" ? proof : f.result.proposedPath!, "late-change");
    } })).rejects.toThrow();
    expect(injected).toBe(true); expect(hash(path.join(held, "xinying.sqlite3"))).toBe(originalHash);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
  it.each(["source-metadata", "source-archive", "candidate-original"])("rechecks a %s change injected inside the pure SQL phase", async kind => {
    const f = await fixture(), sourceHash = hash(path.join(held, "xinying.sqlite3")); let injected = false;
    const originalPrepare = Sqlite.prototype.prepare;
    vi.spyOn(Sqlite.prototype, "prepare").mockImplementation(function (this: Sqlite.Database, sql: string) {
      if (!injected && this.name === path.join(destination, "xinying.sqlite3") && sql.startsWith('UPDATE main."shared_media_assets"')) {
        injected = true;
        fs.appendFileSync(kind === "source-metadata" ? path.join(held, "managed-recovery-originals.json")
          : kind === "source-archive" ? path.join(archive, "payload/assets/image.png") : f.shared.proposedPath!, "synthetic-during-sql-change");
      }
      return originalPrepare.call(this, sql);
    });
    await expect(stage(f.input, f.selection, control)).rejects.toThrow();
    expect(injected).toBe(true); expect(hash(path.join(held, "xinying.sqlite3"))).toBe(sourceHash);
    expect(fs.existsSync(path.join(destination, "managed-recovery-file-rebind.json"))).toBe(false);
    expect(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3"))).toThrow(/待核对/);
  });
});
