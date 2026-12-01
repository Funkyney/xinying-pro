const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-managed-receipts-runtime-/);
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(originalLoad, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0;
const noNetwork = () => { networkCalls++; throw Error("Network is forbidden in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = noNetwork; network.get = noNetwork; }
const net = require("node:net"); net.connect = noNetwork; net.createConnection = noNetwork;
const subprocess = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("Subprocesses are forbidden in this fixture"); };
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { createAppPaths } = compiled("core/paths.js");
const { AiStore } = compiled("main/ai/store.js");
const { createManagedDataBackup, inspectManagedDataBackup, compareManagedBackupReceipts, compareManagedBackupReceiptParents, compareManagedBackupOriginals,
  stageManagedDataRecovery, stageManagedDataRecoveryWithCurrentReceipts, stageManagedDataRecoveryWithCurrentOriginals, previewManagedBackupFileReferences,
  stageManagedDataRecoveryWithReboundFiles } = compiled("main/managed-data-backup.js");
const { managedReceiptDatabaseRevision } = compiled("main/managed-receipt-comparison.js");
const { MANAGED_RECOVERY_HOLD } = compiled("core/recovery-hold.js");
const Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const early = "2026-11-27T00:00:00.000Z", later = "2026-11-28T00:00:00.000Z";
const source = path.join(temporary, "source"), backup = path.join(temporary, "backup"), staged = path.join(temporary, "held-recovery");
const control = { assertIdle() {}, signal: new AbortController().signal };
let database, other;
(async () => {
  try {
    database = new XinyingDatabase(createAppPaths(source).databasePath);
    database.db.prepare("INSERT INTO projects (id,name,platform_workspace_id,platform_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run("synthetic-project", "Synthetic project", "synthetic-workspace", "synthetic-official-project", early, early);
    const store = new AiStore(database, { available: () => false, encrypt: () => { throw Error("No credentials"); }, decrypt: () => { throw Error("No credentials"); } });
    const conversation = store.create("synthetic-project").conversation;
    database.db.exec("CREATE TABLE ai_audio_transcriptions (request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL)");
    const addJob = database.db.prepare("INSERT INTO jobs (id,kind,status,parameters_json,prompt_snapshot,created_at,updated_at) VALUES (?, 'generation', ?, ?, ?, ?, ?)");
    addJob.run("synthetic-job", "submitting", JSON.stringify({ batchId: "synthetic-batch", directorRunKey: "original-request", officialAttempt: { state: "sending", actor: "private-actor", contextRef: "private-context", body: { prompt: "private-prompt" } } }), "private-prompt", early, early);
    addJob.run("backup-only", "queued", "{}", "private-prompt", early, early);
    const submission = { id: "synthetic-submission", conversationId: conversation.id, planId: "synthetic-plan", planRevision: 1, requestId: "original-request", target: { localProjectId: "synthetic-project" },
      count: 1, status: "attention", stage: "submitting", generationJobIds: ["synthetic-job"], authorizationJobIds: [], jobs: [], updatedAt: early };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?,?,?,?,?,?,?,?)").run(submission.id, conversation.id, submission.planId, 1, "synthetic-project", submission.status, JSON.stringify(submission), JSON.stringify({ prompt: "private-plan" }));
    database.db.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run(submission.id, "synthetic-job");
    const transcription = { connectionKey: "private-connection-key", inputKey: "private-input-key", receipt: { requestId: "synthetic-audio", conversationId: conversation.id, status: "unknown", updatedAt: early,
      path: "C:/private/voice.wav", segments: [{ index: 0, status: "unknown", text: "private-transcript" }] } };
    database.db.prepare("INSERT INTO ai_audio_transcriptions VALUES (?,?,?)").run("synthetic-audio", conversation.id, JSON.stringify(transcription));
    const execution = { id: "synthetic-execution", conversationId: conversation.id, status: "interrupted", updatedAt: early, modelRequests: { attempted: 1, unknown: 1, pending: 0 } };
    database.db.prepare("INSERT INTO ai_executions VALUES (?,?,?)").run(execution.id, conversation.id, JSON.stringify(execution));
    const selected = await createManagedDataBackup(source, backup, control), snapshot = path.join(backup, "payload/xinying.sqlite3"), originalHash = hash(snapshot);
    const originalInspect = await inspectManagedDataBackup(backup, control);
    const equal = await compareManagedBackupReceipts(backup, selected.token, database.db, control);
    assert.equal(equal.differences.length, 0); assert.equal(equal.counts.unchanged, 6); assert.equal(equal.counts.unresolvedBackup, 4);
    assert.equal(equal.requiresReceiptReview, true); assert.equal(equal.permitsActivation, false);
    assert.ok(equal.coverage.every(value => value.backup === "present" && value.current === "present"));

    // These are synthetic local states, not requests to any paid provider.
    database.db.prepare("UPDATE jobs SET status = 'running', platform_task_id = 'official:801', parameters_json = ?, updated_at = ? WHERE id = 'synthetic-job'")
      .run(JSON.stringify({ batchId: "synthetic-batch", directorRunKey: "original-request", officialReceipt: { taskId: 801, eventId: 802, projectId: "synthetic-official-project", sessionId: "synthetic-official-session" } }), later);
    database.db.exec("DELETE FROM jobs WHERE id = 'backup-only'");
    addJob.run("current-only", "submitting", "{}", "private-prompt", later, later);
    const submitted = { ...submission, status: "submitted", stage: "finished", updatedAt: later };
    database.db.prepare("UPDATE ai_generation_submissions SET status = ?, data_json = ? WHERE id = ?").run(submitted.status, JSON.stringify(submitted), submitted.id);
    transcription.receipt.status = "completed"; transcription.receipt.updatedAt = later; transcription.receipt.segments[0].status = "completed"; transcription.receipt.segments[0].text = "";
    transcription.receipt.textClearedAt = later;
    database.db.prepare("UPDATE ai_audio_transcriptions SET data_json = ? WHERE request_id = ?").run(JSON.stringify(transcription), "synthetic-audio");
    const report = await compareManagedBackupReceipts(backup, selected.token, database.db, control);
    assert.deepEqual(report.counts, { backup: 6, current: 6, unchanged: 2, currentOnly: 1, backupOnly: 1, changed: 3, unresolvedBackup: 4, unresolvedCurrent: 2 });
    assert.equal(report.permitsActivation, false); assert.equal(report.requiresReceiptReview, true);
    assert.equal(report.differences.find(value => value.recordId === "synthetic-job").chronology, "current-timestamp-later");
    for (const secret of ["private-prompt", "private-plan", "private-transcript", "private-actor", "private-context", "private-connection-key", "private-input-key", "C:/private"]) assert.ok(!JSON.stringify(report).includes(secret));
    assert.equal(hash(snapshot), originalHash);
    assert.equal(fs.existsSync(`${snapshot}-wal`), false); assert.equal(fs.existsSync(`${snapshot}-shm`), false);
    assert.deepEqual(await inspectManagedDataBackup(backup, control), originalInspect);
    await stageManagedDataRecovery(backup, staged, selected.token, control);
    assert.equal(hash(path.join(staged, "xinying.sqlite3")), originalHash);
    assert.throws(() => new XinyingDatabase(path.join(staged, "xinying.sqlite3")), /待核对/);
    assert.ok(fs.existsSync(path.join(staged, MANAGED_RECOVERY_HOLD)));
    const lateStageDirectory = path.join(temporary, "held-late-staging-change"); let lateStageChanged = false;
    await assert.rejects(stageManagedDataRecovery(backup, lateStageDirectory, selected.token, { ...control, assertIdle() {
      if (lateStageChanged || !fs.existsSync(path.join(lateStageDirectory, "managed-recovery-stage.json"))) return;
      lateStageChanged = true; fs.appendFileSync(path.join(lateStageDirectory, "xinying.sqlite3"), "synthetic-late-database-change");
    } }), /不一致|变化/);
    assert.equal(lateStageChanged, true); assert.throws(() => new XinyingDatabase(path.join(lateStageDirectory, "xinying.sqlite3")), /待核对/);
    assert.equal(database.db.prepare("SELECT platform_task_id FROM jobs WHERE id = 'synthetic-job'").get().platform_task_id, "official:801");
    const preserved = path.join(temporary, "held-current-receipts"), revision = managedReceiptDatabaseRevision(database.db);
    const preservation = await stageManagedDataRecoveryWithCurrentReceipts(backup, preserved, selected.token, database.db,
      { backupLedgerToken: report.backupLedgerToken, currentLedgerToken: report.currentLedgerToken }, control);
    assert.equal(managedReceiptDatabaseRevision(database.db), revision);
    assert.equal(preservation.permitsActivation, false); assert.equal(preservation.receiptMerge.after.counts.currentOnly, 0); assert.equal(preservation.receiptMerge.after.counts.changed, 0);
    assert.equal(preservation.receiptMerge.after.counts.backupOnly, 1); assert.equal(preservation.receiptMerge.after.counts.unresolvedCurrent, 2);
    const preservedFile = path.join(preserved, "xinying.sqlite3"), readPreserved = new Sqlite(preservedFile, { readonly: true, fileMustExist: true });
    try {
      assert.deepEqual(readPreserved.prepare("SELECT * FROM jobs WHERE id = 'synthetic-job'").get(), database.db.prepare("SELECT * FROM jobs WHERE id = 'synthetic-job'").get());
      assert.equal(readPreserved.prepare("SELECT count(*) AS count FROM jobs").get().count, 3);
      assert.equal(JSON.parse(readPreserved.prepare("SELECT data_json FROM ai_audio_transcriptions").get().data_json).receipt.segments[0].text, "");
      assert.equal(readPreserved.pragma("integrity_check", { simple: true }), "ok");
    } finally { readPreserved.close(); }
    const proof = JSON.parse(fs.readFileSync(path.join(preserved, "managed-recovery-receipts.json"), "utf8"));
    assert.equal(proof.database.sha256, hash(preservedFile)); assert.equal(proof.database.bytes, fs.statSync(preservedFile).size);
    assert.equal(proof.intentSha256, hash(path.join(preserved, "managed-recovery-receipts-intent.json")));
    assert.equal(preservation.databaseSha256, proof.database.sha256); assert.equal(proof.permitsActivation, false);
    assert.ok(["-wal", "-shm", "-journal"].every(suffix => !fs.existsSync(`${preservedFile}${suffix}`)));
    assert.throws(() => new XinyingDatabase(preservedFile), /待核对/);
    for (const secret of ["private-prompt", "private-plan", "private-transcript", "private-connection-key", "private-input-key"]) assert.ok(!JSON.stringify(preservation).includes(secret));
    assert.equal(hash(snapshot), originalHash); assert.deepEqual(await inspectManagedDataBackup(backup, control), originalInspect);

    // Change an explicit synthetic association. Preserve exact current links,
    // removing obsolete links only in the new held copy, not source/archive.
    submitted.generationJobIds = ["current-only"];
    database.db.prepare("UPDATE ai_generation_submissions SET data_json = ? WHERE id = ?").run(JSON.stringify(submitted), submitted.id);
    database.db.exec("DELETE FROM ai_generation_submission_jobs");
    database.db.prepare("INSERT INTO ai_generation_submission_jobs VALUES (?,?)").run(submitted.id, "current-only");
    const relinked = await compareManagedBackupReceipts(backup, selected.token, database.db, control), relinkRevision = managedReceiptDatabaseRevision(database.db), relinkDirectory = path.join(temporary, "held-relinked");
    const relinkResult = await stageManagedDataRecoveryWithCurrentReceipts(backup, relinkDirectory, selected.token, database.db,
      { backupLedgerToken: relinked.backupLedgerToken, currentLedgerToken: relinked.currentLedgerToken }, control);
    assert.equal(relinkResult.receiptMerge.removedObsoleteLinks, 1); assert.equal(managedReceiptDatabaseRevision(database.db), relinkRevision);
    const readRelinked = new Sqlite(path.join(relinkDirectory, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    try { assert.deepEqual(readRelinked.prepare("SELECT * FROM ai_generation_submission_jobs").all(), [{ submission_id: submitted.id, job_id: "current-only" }]); }
    finally { readRelinked.close(); }
    assert.throws(() => new XinyingDatabase(path.join(relinkDirectory, "xinying.sqlite3")), /待核对/);

    const staleTarget = path.join(temporary, "must-not-exist");
    await assert.rejects(stageManagedDataRecoveryWithCurrentReceipts(backup, staleTarget, selected.token, database.db,
      { backupLedgerToken: report.backupLedgerToken, currentLedgerToken: report.currentLedgerToken }, control), /选定核对/);
    assert.equal(fs.existsSync(staleTarget), false);
    // A real new local project/conversation with private data and nonexistent
    // reference paths. Parent preservation must not follow those paths or
    // activate the stored workspace grant / submit anything.
    database.db.prepare("INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)").run("parent-project-new", "private-new-project-name", later, later);
    const newConversation = store.create("parent-project-new").conversation;
    store.update(newConversation.id, { draft: "private-new-draft", workspace: { root: "C:/private/not-a-real-workspace", mode: "full-access", cloudAnalysis: true, platformUpload: true } });
    const messageOrder = ["z-parent-message-new", "parent-message-new", "a-parent-message-new"];
    for (const id of messageOrder) store.saveMessage({ id, conversationId: newConversation.id, role: "user", text: "private-new-message", status: "completed", createdAt: later });
    database.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("parent-shared-new", "private-shared", "C:/private/nonexistent-shared.png", "image/png", 10, "a".repeat(64), later, later);
    database.db.prepare("INSERT INTO reference_assets (id,project_id,source_shared_media_id,name,file_path,mime_type,file_size,position,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run("parent-reference-new", "parent-project-new", "parent-shared-new", "private-reference", "C:/private/nonexistent-reference.png", "image/png", 10, 0, "a".repeat(64), later);
    database.db.prepare("INSERT INTO jobs (id,kind,project_id,status,platform_task_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("parent-job-new", "generation", "parent-project-new", "running", "official:880", later, later);
    database.db.prepare("INSERT INTO job_events (job_id,level,code,message,created_at) VALUES (?,?,?,?,?)").run("parent-job-new", "info", "FIXTURE", "private-parent-event", later);
    database.db.prepare("INSERT INTO platform_results (id,project_id,job_id,created_at,last_seen_at) VALUES (?,?,?,?,?)").run("parent-result-new", "parent-project-new", "parent-job-new", later, later);
    database.db.prepare("INSERT INTO ai_executions VALUES (?,?,?)").run("parent-execution-new", newConversation.id, JSON.stringify({ id: "parent-execution-new", conversationId: newConversation.id,
      status: "interrupted", updatedAt: later, modelRequests: { attempted: 1, unknown: 0, pending: 0 } }));
    const parentPreview = await compareManagedBackupReceiptParents(backup, selected.token, database.db, control);
    assert.equal(parentPreview.records, 9); assert.equal(parentPreview.permitsActivation, false);
    for (const secret of ["private-new-project-name", "private-new-draft", "private-new-message", "C:/private", "private-parent-event"]) assert.ok(!JSON.stringify(parentPreview).includes(secret));
    store.update(newConversation.id, { draft: "private-newer-draft" });
    const staleParentTarget = path.join(temporary, "stale-parent-must-not-exist");
    await assert.rejects(stageManagedDataRecoveryWithCurrentReceipts(backup, staleParentTarget, selected.token, database.db,
      { backupLedgerToken: parentPreview.backupLedgerToken, currentLedgerToken: parentPreview.currentLedgerToken, parentToken: parentPreview.token }, control), /关联对象与选定版本/);
    assert.equal(fs.existsSync(staleParentTarget), false);
    const freshParents = await compareManagedBackupReceiptParents(backup, selected.token, database.db, control), parentRevision = managedReceiptDatabaseRevision(database.db), parentDirectory = path.join(temporary, "held-new-parents");
    const parents = await stageManagedDataRecoveryWithCurrentReceipts(backup, parentDirectory, selected.token, database.db,
      { backupLedgerToken: freshParents.backupLedgerToken, currentLedgerToken: freshParents.currentLedgerToken, parentToken: freshParents.token }, control);
    assert.equal(managedReceiptDatabaseRevision(database.db), parentRevision); assert.equal(parents.receiptMerge.parentPreservation.token, freshParents.token);
    const readParents = new Sqlite(path.join(parentDirectory, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    try {
      for (const table of ["projects", "ai_conversations", "ai_messages", "reference_assets", "shared_media_assets", "platform_results", "job_events"]) {
        assert.deepEqual(readParents.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), database.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
      }
      assert.deepEqual(readParents.prepare("SELECT id FROM ai_messages WHERE conversation_id = ? ORDER BY rowid").all(newConversation.id), messageOrder.map(id => ({ id })));
      assert.equal(readParents.pragma("foreign_key_check").length, 0); assert.equal(readParents.pragma("integrity_check", { simple: true }), "ok");
    } finally { readParents.close(); }
    assert.throws(() => new XinyingDatabase(path.join(parentDirectory, "xinying.sqlite3")), /待核对/);
    const parentProof = JSON.parse(fs.readFileSync(path.join(parentDirectory, "managed-recovery-receipts.json"), "utf8"));
    assert.equal(parentProof.parentPreservation.token, freshParents.token); assert.equal(parentProof.parentPreservation.requiresPermissionRevalidation, true);
    assert.equal(parentProof.database.sha256, hash(path.join(parentDirectory, "xinying.sqlite3"))); assert.equal(hash(snapshot), originalHash);
    // Original bytes come only from another explicitly selected immutable
    // snapshot. Database reference paths above remain deliberately nonexistent.
    const originalNames = ["assets/new/reference.png", "outputs/new/original.mov", "ai-chat-attachments/new/audio.wav"];
    for (const name of [...originalNames, "ai-director/engine/sessions/new/session.jsonl"]) {
      const file = path.join(source, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `private-original:${name}`);
    }
    const mappedOriginal = path.join(source, originalNames[0]), mappedOutput = path.join(source, originalNames[1]);
    database.db.prepare("INSERT INTO shared_media_assets VALUES (?,?,?,?,?,?,?,?)").run("original-mapped-shared", "private-mapped-name", mappedOriginal, "image/png", fs.statSync(mappedOriginal).size, hash(mappedOriginal), later, later);
    database.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(mappedOutput, "parent-result-new");
    const protectedReferences = JSON.stringify([{ filePath: mappedOriginal, fileSize: fs.statSync(mappedOriginal).size, sha256: hash(mappedOriginal) }]);
    database.db.prepare("UPDATE jobs SET references_json = ? WHERE id = ?").run(protectedReferences, "parent-job-new");
    const currentArchive = path.join(temporary, "current-originals-archive"), currentArchiveReport = await createManagedDataBackup(source, currentArchive, control);
    const originalsDirectory = path.join(temporary, "held-current-originals"), currentArchiveDatabase = path.join(currentArchive, "payload/xinying.sqlite3"), currentArchiveHash = hash(currentArchiveDatabase);
    const fileReferences = await previewManagedBackupFileReferences(currentArchive, currentArchiveReport.token, originalsDirectory, control);
    assert.equal(fileReferences.counts["verified-file"], 3); assert.ok(fileReferences.counts["external-reference"] > 0);
    assert.equal(fileReferences.candidateVerified, false); assert.equal(fileReferences.permitsActivation, false);
    assert.equal(fileReferences.references.find(value => value.source === "shared_media_assets" && value.status === "verified-file").proposedPath, path.join(originalsDirectory, originalNames[0]));
    assert.equal(fileReferences.references.find(value => value.source === "jobs" && value.status === "verified-file").disposition, "preserve-history-use-separate-resolution");
    assert.equal(fileReferences.references.find(value => value.disposition === "reauthorize-workspace").status, "external-reference");
    assert.equal(fs.existsSync(originalsDirectory), false); assert.equal(hash(currentArchiveDatabase), currentArchiveHash);
    for (const secret of ["private-prompt", "private-plan", "private-mapped-name", "private-new-draft", "C:/private", mappedOriginal, mappedOutput]) assert.ok(!JSON.stringify(fileReferences).includes(secret));
    assert.notEqual((await previewManagedBackupFileReferences(currentArchive, currentArchiveReport.token, path.join(temporary, "different-future-location"), control)).token, fileReferences.token);
    await assert.rejects(previewManagedBackupFileReferences(currentArchive, "0".repeat(64), originalsDirectory, control), /选定版本/);
    assert.equal(fs.existsSync(originalsDirectory), false);
    // New single-snapshot held copy, not the mixed-receipt/original candidate.
    // Only current mutable paths are selected. Paid references remain exact.
    const reboundDirectory = path.join(temporary, "held-rebound-current-files");
    const reboundPreview = await previewManagedBackupFileReferences(currentArchive, currentArchiveReport.token, reboundDirectory, control);
    const referenceTokens = reboundPreview.references.filter(value => value.status === "verified-file" && value.disposition === "local-asset-rebind-review").map(value => value.selectionToken);
    assert.equal(referenceTokens.length, 2);
    await assert.rejects(stageManagedDataRecoveryWithReboundFiles(currentArchive, reboundDirectory, currentArchiveReport.token,
      { previewToken: fileReferences.token, referenceTokens }, control), /结构|选择/);
    assert.equal(fs.existsSync(reboundDirectory), false);
    const liveRevisionBeforeRebind = managedReceiptDatabaseRevision(database.db);
    const rebound = await stageManagedDataRecoveryWithReboundFiles(currentArchive, reboundDirectory, currentArchiveReport.token,
      { previewToken: reboundPreview.token, referenceTokens }, control);
    assert.equal(rebound.fileRebind.selected, 2); assert.equal(rebound.permitsActivation, false);
    assert.equal(rebound.fileRebind.otherDatabaseValuesPreserved, true);
    const reboundRead = new Sqlite(path.join(reboundDirectory, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    const reboundSource = new Sqlite(currentArchiveDatabase, { readonly: true, fileMustExist: true });
    try {
      const currentPath = reboundRead.prepare("SELECT file_path FROM shared_media_assets WHERE id = ?").get("original-mapped-shared").file_path;
      const resultPath = reboundRead.prepare("SELECT output_path FROM platform_results WHERE id = ?").get("parent-result-new").output_path;
      assert.equal(currentPath, path.join(reboundDirectory, originalNames[0])); assert.equal(resultPath, path.join(reboundDirectory, originalNames[1]));
      assert.equal(hash(currentPath), hash(path.join(currentArchive, "payload", originalNames[0]))); assert.equal(hash(resultPath), hash(path.join(currentArchive, "payload", originalNames[1])));
      assert.equal(reboundRead.prepare("SELECT references_json FROM jobs WHERE id = ?").get("parent-job-new").references_json, protectedReferences);
      for (const table of ["jobs", "ai_conversations", "ai_messages", "ai_generation_submissions", "ai_generation_submission_jobs", "ai_audio_transcriptions", "ai_executions", "settings"])
        assert.deepEqual(reboundRead.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), reboundSource.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
      assert.equal(reboundRead.pragma("integrity_check", { simple: true }), "ok"); assert.equal(reboundRead.pragma("foreign_key_check").length, 0);
    } finally { reboundRead.close(); reboundSource.close(); }
    const reboundProof = JSON.parse(fs.readFileSync(path.join(reboundDirectory, "managed-recovery-file-rebind.json"), "utf8"));
    assert.equal(reboundProof.database.sha256, hash(path.join(reboundDirectory, "xinying.sqlite3")));
    assert.equal(reboundProof.database.sha256, rebound.databaseSha256); assert.equal(reboundProof.fileRebind.previewToken, reboundPreview.token);
    assert.equal(reboundProof.intentSha256, hash(path.join(reboundDirectory, "managed-recovery-file-rebind-intent.json")));
    assert.equal(reboundProof.stagingSha256, hash(path.join(reboundDirectory, "managed-recovery-stage.json")));
    assert.equal(managedReceiptDatabaseRevision(database.db), liveRevisionBeforeRebind);
    assert.equal(hash(currentArchiveDatabase), currentArchiveHash); assert.deepEqual(await inspectManagedDataBackup(currentArchive, control), currentArchiveReport);
    for (const suffix of ["-wal", "-shm", "-journal"]) assert.equal(fs.existsSync(path.join(reboundDirectory, `xinying.sqlite3${suffix}`)), false);
    assert.throws(() => new XinyingDatabase(path.join(reboundDirectory, "xinying.sqlite3")), /待核对/);
    for (const secret of ["private-prompt", "private-plan", "private-mapped-name", "private-new-draft", "C:/private", mappedOriginal, mappedOutput]) assert.ok(!JSON.stringify(rebound).includes(secret));
    const currentSnapshot = new Sqlite(path.join(currentArchive, "payload/xinying.sqlite3"), { readonly: true, fileMustExist: true });
    let originalParents;
    try { originalParents = await compareManagedBackupReceiptParents(backup, selected.token, currentSnapshot, control); } finally { currentSnapshot.close(); }
    const originalPreview = await compareManagedBackupOriginals(backup, selected.token, currentArchive, currentArchiveReport.token, control);
    assert.equal(originalPreview.files, 3); assert.equal(originalPreview.conflicts.length, 0); assert.ok(originalPreview.excludedCurrentEntries > 0);
    assert.ok(!JSON.stringify(originalPreview).includes("private-original:"));
    const originalsResult = await stageManagedDataRecoveryWithCurrentOriginals(backup, originalsDirectory, selected.token, currentArchive, currentArchiveReport.token,
      { backupLedgerToken: originalParents.backupLedgerToken, currentLedgerToken: originalParents.currentLedgerToken, parentToken: originalParents.token, originalsToken: originalPreview.token }, control);
    for (const name of originalNames) assert.equal(fs.readFileSync(path.join(originalsDirectory, name), "utf8"), `private-original:${name}`);
    assert.equal(fs.existsSync(path.join(originalsDirectory, "ai-director/engine/sessions/new/session.jsonl")), false);
    assert.equal(originalsResult.permitsActivation, false); assert.equal(originalsResult.receiptMerge.parentPreservation.records, 9);
    const originalsProof = JSON.parse(fs.readFileSync(path.join(originalsDirectory, "managed-recovery-originals.json"), "utf8"));
    assert.equal(originalsProof.intentSha256, hash(path.join(originalsDirectory, "managed-recovery-originals-intent.json")));
    assert.equal(originalsProof.receiptsSha256, hash(path.join(originalsDirectory, "managed-recovery-receipts.json")));
    assert.equal(originalsProof.database.sha256, hash(path.join(originalsDirectory, "xinying.sqlite3")));
    assert.throws(() => new XinyingDatabase(path.join(originalsDirectory, "xinying.sqlite3")), /待核对/);
    const originalsRead = new Sqlite(path.join(originalsDirectory, "xinying.sqlite3"), { readonly: true });
    try {
      assert.deepEqual(originalsRead.prepare("SELECT id FROM ai_messages WHERE conversation_id = ? ORDER BY rowid").all(newConversation.id), messageOrder.map(id => ({ id })));
      assert.equal(originalsRead.pragma("integrity_check", { simple: true }), "ok"); assert.equal(originalsRead.pragma("foreign_key_check").length, 0);
      assert.equal(originalsRead.prepare("SELECT references_json FROM jobs WHERE id = ?").get("parent-job-new").references_json, protectedReferences);
      assert.equal(originalsRead.prepare("SELECT output_path FROM platform_results WHERE id = ?").get("parent-result-new").output_path, mappedOutput);
    } finally { originalsRead.close(); }
    assert.deepEqual(await inspectManagedDataBackup(currentArchive, control), currentArchiveReport); assert.equal(hash(snapshot), originalHash);
    const staleOriginalsTarget = path.join(temporary, "stale-originals-must-not-exist");
    await assert.rejects(stageManagedDataRecoveryWithCurrentOriginals(backup, staleOriginalsTarget, selected.token, currentArchive, currentArchiveReport.token,
      { backupLedgerToken: originalParents.backupLedgerToken, currentLedgerToken: originalParents.currentLedgerToken, parentToken: originalParents.token, originalsToken: "0".repeat(64) }, control), /选定核对标识/);
    assert.equal(fs.existsSync(staleOriginalsTarget), false);
    await assert.rejects(compareManagedBackupReceipts(backup, "0".repeat(64), database.db, control), /选定版本/);
    const aborted = new AbortController(); aborted.abort(Error("synthetic cancellation"));
    await assert.rejects(compareManagedBackupReceipts(backup, selected.token, database.db, { ...control, signal: aborted.signal }), /synthetic cancellation/);
    other = new Sqlite(database.db.name); let committed = false;
    await assert.rejects(compareManagedBackupReceipts(backup, selected.token, database.db, { ...control, assertIdle() {
      if (database.db.inTransaction && !committed) { committed = true; other.exec("UPDATE jobs SET status = 'needs-human' WHERE id = 'current-only'"); }
    } }), /数据库.*变化/);
    assert.ok(committed); assert.equal(database.db.inTransaction, false);
    assert.equal(networkCalls, 0); assert.equal(processStarts, 0);
    process.stdout.write(`${JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      coverageSources: report.coverage.length, changedReceipts: report.counts.changed, currentOnly: report.counts.currentOnly, backupOnly: report.counts.backupOnly,
      unknownEqualRecordsRemainHeld: true, noPrivatePayloadInReport: true, archiveUnchanged: true, noArchiveSidecars: true,
      heldStagingUnchanged: true, lateStageMutationRejected: true, currentReceiptPreserved: true, staleTokenRejected: true, cancellationRejected: true, externalCommitRejected: true,
      heldReceiptPreservation: { fullCurrentRowsEqual: true, clearedTranscriptPreserved: true, backupOnlyRetained: true, unknownRecordsRemainHeld: true,
        exactCurrentLinks: true, obsoleteLinksRemoved: relinkResult.receiptMerge.removedObsoleteLinks, liveDatabaseUnchanged: true, archiveUnchanged: hash(snapshot) === originalHash,
        completionBoundToActualDatabase: true, intentHashVerified: true, reopenedIntegrity: "ok", noCandidateSidecars: true, staleLedgerRejectedBeforeCreation: true, permitsActivation: false },
      missingParentPreservation: { records: freshParents.records, projectAndConversationExact: true, messagesAndReferenceOrderExact: true, sameTimestampMessageOrderExact: true, resultAndEventsExact: true,
        sourceUnchanged: true, previewHasNoPrivatePayload: true, staleDraftRejectedBeforeCreation: true, foreignKeysValid: true, completionHashValid: true,
        requiresFileReconciliation: parents.receiptMerge.parentPreservation.requiresFileReconciliation, requiresPermissionRevalidation: parents.receiptMerge.parentPreservation.requiresPermissionRevalidation,
        requiresPlatformRevalidation: parents.receiptMerge.parentPreservation.requiresPlatformRevalidation, permitsActivation: parents.permitsActivation },
      additiveOriginalPreservation: { files: originalsResult.originals.files, originalBytesEqual: true, currentArchiveUnchanged: true, backupUnchanged: true,
        parentsAndMessageOrderPreserved: true, completionHashesValid: true, staleTokenRejectedBeforeCreation: true, newEngineSessionsNotMixed: true, foreignKeysAndIntegrityValid: true,
        requiresFileReconciliation: originalsResult.originals.requiresFileReconciliation, requiresPermissionRevalidation: originalsResult.originals.requiresPermissionRevalidation,
        requiresPlatformRevalidation: originalsResult.originals.requiresPlatformRevalidation, requiresEngineReconciliation: originalsResult.originals.requiresEngineReconciliation, permitsActivation: originalsResult.permitsActivation },
      fileReferencePreview: { verifiedFiles: fileReferences.counts["verified-file"], externalReferencesReported: fileReferences.counts["external-reference"] > 0,
        exactProposedLocation: true, paidReferencesUnchanged: true, oldDatabasePathsNotRewritten: true, sourceArchiveUnchanged: hash(currentArchiveDatabase) === currentArchiveHash,
        privatePathsAndPayloadNotReturned: true, staleManifestRejected: true, destinationBoundToToken: true, noCandidateCreatedByPreview: true,
        candidateVerified: fileReferences.candidateVerified, permitsActivation: fileReferences.permitsActivation },
      selectedFileRebinding: { selected: rebound.fileRebind.selected, currentPathsResolveToCopiedBytes: true, paidReferencesAndAllEightProtectedTablesUnchanged: true,
        explicitSelectionRequiredBeforeCreation: true, liveDatabaseUnchanged: true, archiveUnchanged: hash(currentArchiveDatabase) === currentArchiveHash,
        completionHashesValid: true, foreignKeysAndIntegrityValid: true, noCandidateSidecars: true, privatePathsAndPayloadNotReturned: true,
        otherDatabaseValuesPreserved: rebound.fileRebind.otherDatabaseValuesPreserved, requiresReceiptReview: rebound.fileRebind.requiresReceiptReview,
        requiresPermissionRevalidation: rebound.fileRebind.requiresPermissionRevalidation, requiresPlatformRevalidation: rebound.fileRebind.requiresPlatformRevalidation,
        requiresEngineReconciliation: rebound.fileRebind.requiresEngineReconciliation, permitsActivation: rebound.permitsActivation },
      permitsActivation: report.permitsActivation, syntheticGenerationRows: database.db.prepare("SELECT count(*) AS count FROM jobs").get().count, platformDispatches: 0, networkCalls, processStarts })}\n`);
  } finally { other?.close(); database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
