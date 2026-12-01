const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-original-conflicts-runtime-/);
let networkCalls = 0, processStarts = 0, productionMainStarted = false;
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) { productionMainStarted = true; throw Error("Production main is forbidden"); }
  return Reflect.apply(originalLoad, this, [request, ...args]);
};
const noNetwork = () => { networkCalls++; throw Error("Network is forbidden"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = noNetwork; network.get = noNetwork; }
const net = require("node:net"); net.connect = noNetwork; net.createConnection = noNetwork;
const subprocess = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("Subprocesses are forbidden"); };
const compiled = name => require(path.join(repo, "dist-electron", name));
const { XinyingDatabase } = compiled("core/database.js"), { createAppPaths } = compiled("core/paths.js");
const { MANAGED_RECOVERY_HOLD } = compiled("core/recovery-hold.js");
const { createManagedDataBackup, inspectManagedDataBackup, compareManagedBackupOriginals, compareManagedBackupReceiptParents,
  previewManagedOriginalConflictResolution, stageManagedDataRecoveryWithCurrentOriginals,
  previewManagedMixedRecoveryFileReferences, stageManagedMixedRecoveryWithReboundFiles } = compiled("main/managed-data-backup.js");
const Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const control = { assertIdle() {}, signal: new AbortController().signal };
let database;
(async () => {
  try {
    const source = path.join(temporary, "source"), archive = path.join(temporary, "backup"), recent = path.join(temporary, "recent");
    database = new XinyingDatabase(createAppPaths(source).databasePath);
    const original = path.join(source, "assets/reference.png"), now = "2026-11-29T00:00:00.000Z";
    fs.writeFileSync(original, "synthetic-backup-original");
    database.db.prepare("INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)").run("project", "Synthetic project", now, now);
    database.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("material", "Synthetic material", original, "image/png", fs.statSync(original).size, hash(original), now, now);
    const oldReferences = JSON.stringify([{ filePath: original, sha256: hash(original), fileSize: fs.statSync(original).size }]);
    database.db.prepare("INSERT INTO jobs (id,kind,project_id,status,references_json,parameters_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run("paid-job", "generation", "project", "running", oldReferences, JSON.stringify({ officialReceipt: { taskId: 801, eventId: 802, projectId: "remote-project", sessionId: "remote-session" } }), now, now);
    const backup = await createManagedDataBackup(source, archive, control);
    fs.writeFileSync(original, "synthetic-current-original");
    fs.mkdirSync(path.join(source, "assets/new")); fs.writeFileSync(path.join(source, "assets/new/child.txt"), "synthetic-addition");
    database.db.prepare("UPDATE shared_media_assets SET sha256 = ?, file_size = ? WHERE id = 'material'").run(hash(original), fs.statSync(original).size);
    const current = await createManagedDataBackup(source, recent, control);
    const beforeArchive = hash(path.join(archive, "payload/xinying.sqlite3")), beforeRecent = hash(path.join(recent, "payload/xinying.sqlite3"));
    const currentDatabase = new Sqlite(path.join(recent, "payload/xinying.sqlite3"), { readonly: true });
    let parents;
    try { parents = await compareManagedBackupReceiptParents(archive, backup.token, currentDatabase, control); } finally { currentDatabase.close(); }
    const originals = await compareManagedBackupOriginals(archive, backup.token, recent, current.token, control);
    const resolution = await previewManagedOriginalConflictResolution(archive, backup.token, recent, current.token, control);
    assert.equal(originals.conflicts.length, 1); assert.equal(resolution.relocatedEntries, 1);
    const selected = { originalsToken: originals.token, conflictResolutionToken: resolution.token,
      backupLedgerToken: parents.backupLedgerToken, currentLedgerToken: parents.currentLedgerToken, parentToken: parents.token };
    const stale = path.join(temporary, "stale-rejected");
    await assert.rejects(stageManagedDataRecoveryWithCurrentOriginals(archive, stale, backup.token, recent, current.token, { ...selected, conflictResolutionToken: "0".repeat(64) }, control));
    assert.equal(fs.existsSync(stale), false);
    fs.writeFileSync(original, "synthetic-live-version-not-selected");
    const destination = path.join(temporary, "held"), result = await stageManagedDataRecoveryWithCurrentOriginals(archive, destination, backup.token, recent, current.token, selected, control);
    const moved = resolution.copies.find(item => item.sourcePath === "assets/reference.png"); assert.ok(moved);
    assert.equal(fs.readFileSync(path.join(destination, "assets/reference.png"), "utf8"), "synthetic-backup-original");
    assert.equal(fs.readFileSync(path.join(destination, moved.destinationPath), "utf8"), "synthetic-current-original");
    assert.equal(fs.readFileSync(path.join(destination, "assets/new/child.txt"), "utf8"), "synthetic-addition");
    assert.equal(fs.readFileSync(original, "utf8"), "synthetic-live-version-not-selected");
    const proof = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-originals.json"), "utf8"));
    const mappings = JSON.parse(fs.readFileSync(path.join(destination, "managed-recovery-original-mappings.json"), "utf8"));
    assert.deepEqual(mappings.conflictResolution, resolution); assert.equal(proof.conflictResolutionToken, resolution.token);
    assert.equal(proof.mappingsSha256, hash(path.join(destination, "managed-recovery-original-mappings.json")));
    assert.equal(proof.intentSha256, hash(path.join(destination, "managed-recovery-originals-intent.json")));
    assert.equal(proof.receiptsSha256, hash(path.join(destination, "managed-recovery-receipts.json")));
    assert.equal(proof.database.sha256, hash(path.join(destination, "xinying.sqlite3")));
    let reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true });
    try {
      assert.equal(reader.pragma("integrity_check", { simple: true }), "ok"); assert.deepEqual(reader.pragma("foreign_key_check"), []);
      assert.equal(reader.prepare("SELECT references_json FROM jobs WHERE id = 'paid-job'").get().references_json, oldReferences);
      assert.equal(reader.prepare("SELECT file_path FROM shared_media_assets WHERE id = 'material'").get().file_path, original);
    } finally { reader.close(); }
    assert.throws(() => new XinyingDatabase(path.join(destination, "xinying.sqlite3")), /待核对/);
    for (const suffix of ["-wal", "-shm", "-journal"]) assert.equal(fs.existsSync(path.join(destination, `xinying.sqlite3${suffix}`)), false);
    // Reopen the actual final database rather than treating a file hash or a
    // completion JSON as proof of SQLite closure and subsequent readability.
    reader = new Sqlite(path.join(destination, "xinying.sqlite3"), { readonly: true });
    try { assert.equal(reader.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 1); } finally { reader.close(); }
    const reboundDirectory = path.join(temporary, "held-mixed-rebound"), mixedInput = { directory: archive, manifestToken: backup.token, currentDirectory: recent, currentManifestToken: current.token,
      candidateDirectory: destination, candidateToken: result.candidateToken, destination: reboundDirectory };
    const mixed = await previewManagedMixedRecoveryFileReferences(mixedInput, control);
    const oldAlternative = mixed.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "backup");
    const newAlternative = mixed.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "current");
    assert.ok(oldAlternative && newAlternative); assert.equal(oldAlternative.status, "verified-file"); assert.equal(newAlternative.status, "content-mismatch");
    const mixedSelected = { previewToken: mixed.token, referenceTokens: [oldAlternative.selectionToken] };
    const mixedSourceBefore = hash(path.join(destination, "xinying.sqlite3"));
    const rebound = await stageManagedMixedRecoveryWithReboundFiles(mixedInput, mixedSelected, control);
    assert.equal(rebound.fileRebind.selected, 1); assert.equal(rebound.fileRebind.unchangedReferences, mixed.uniqueReferences - 1);
    assert.equal(fs.readFileSync(oldAlternative.proposedPath, "utf8"), "synthetic-backup-original");
    const reboundProof = JSON.parse(fs.readFileSync(path.join(reboundDirectory, "managed-recovery-file-rebind.json"), "utf8"));
    const evidence = JSON.parse(fs.readFileSync(path.join(reboundDirectory, "managed-recovery-source-originals.json"), "utf8"));
    assert.equal(evidence.sourceCandidateToken, result.candidateToken); assert.equal(evidence.selectedReferences[0].origin.kind, "backup");
    assert.equal(reboundProof.sourceEvidenceSha256, hash(path.join(reboundDirectory, "managed-recovery-source-originals.json")));
    assert.equal(reboundProof.database.sha256, hash(path.join(reboundDirectory, "xinying.sqlite3")));
    reader = new Sqlite(path.join(reboundDirectory, "xinying.sqlite3"), { readonly: true });
    try {
      assert.equal(reader.prepare("SELECT file_path FROM shared_media_assets WHERE id = 'material'").get().file_path, oldAlternative.proposedPath);
      assert.equal(reader.prepare("SELECT references_json FROM jobs WHERE id = 'paid-job'").get().references_json, oldReferences);
      assert.equal(reader.pragma("integrity_check", { simple: true }), "ok"); assert.deepEqual(reader.pragma("foreign_key_check"), []);
    } finally { reader.close(); }
    assert.equal(hash(path.join(destination, "xinying.sqlite3")), mixedSourceBefore);
    assert.throws(() => new XinyingDatabase(path.join(reboundDirectory, "xinying.sqlite3")), /待核对/);
    const rejectedDirectory = path.join(temporary, "mixed-unsafe-choice");
    const unsafePreview = await previewManagedMixedRecoveryFileReferences({ ...mixedInput, destination: rejectedDirectory }, control);
    await assert.rejects(stageManagedMixedRecoveryWithReboundFiles({ ...mixedInput, destination: rejectedDirectory },
      { previewToken: unsafePreview.token, referenceTokens: [unsafePreview.references.find(item => item.source === "shared_media_assets" && item.origin.kind === "current").selectionToken] }, control));
    assert.equal(fs.existsSync(rejectedDirectory), false);
    const failed = path.join(temporary, "held-late-mapping-change"); let injected = false;
    await assert.rejects(stageManagedDataRecoveryWithCurrentOriginals(archive, failed, backup.token, recent, current.token, selected, { ...control, assertIdle() {
      const mapping = path.join(failed, "managed-recovery-original-mappings.json");
      if (injected || !fs.existsSync(mapping)) return; injected = true; fs.appendFileSync(mapping, "synthetic-late-change");
    } }));
    assert.equal(injected, true); assert.ok(fs.existsSync(path.join(failed, MANAGED_RECOVERY_HOLD)));
    assert.throws(() => new XinyingDatabase(path.join(failed, "xinying.sqlite3")), /待核对/);
    assert.equal(hash(path.join(archive, "payload/xinying.sqlite3")), beforeArchive); assert.equal(hash(path.join(recent, "payload/xinying.sqlite3")), beforeRecent);
    assert.deepEqual(await inspectManagedDataBackup(archive, control), backup); assert.deepEqual(await inspectManagedDataBackup(recent, control), current);
    for (const value of [source, "synthetic-backup-original", "synthetic-current-original", "synthetic-live-version"]) assert.ok(!JSON.stringify(resolution).includes(value));
    database.close(); database = undefined;
    process.stdout.write(JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node }, copies: resolution.copies.length,
      relocatedEntries: resolution.relocatedEntries, permitsActivation: result.permitsActivation, bothVersionsPreserved: true, sourceMappingsExact: true,
      unrelatedAdditionsPreserved: true, liveFilesNotUsed: true, databaseReferencesUnchanged: true, paidReferencesUnchanged: true,
      staleSelectionRejectedBeforeCreation: true, lateMappingChangeRejected: true, failedCandidateHeld: true,
      completionHashesValid: true, snapshotDatabasesUnchanged: true, sqliteReopened: true, foreignKeysAndIntegrityValid: true, noCandidateSidecars: true,
      privatePathsAndPayloadNotReturned: true, mixedRebinding: { selected: rebound.fileRebind.selected, permitsActivation: rebound.permitsActivation,
        correctVersionBytes: true, wrongHashRejectedBeforeCreation: true, originalMixedDatabaseUnchanged: true, historicalReferencesUnchanged: true,
        exactOriginEvidence: true, evidenceAndFinalDatabaseHashesValid: true, sqliteClosedAndReadable: true, candidateRemainsHeld: true },
      networkCalls, processStarts, productionMainStarted }) + "\n");
  } finally { if (database?.db.open) database.close(); }
})().catch(error => { process.stderr.write(String(error.stack ?? error) + "\n"); process.exitCode = 1; });
