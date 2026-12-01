const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash, randomUUID } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-db-migration-runtime-/);
const load = Module._load, productionMain = path.join(repo, "dist-electron/main/main.js");
Module._load = function (request, ...args) {
  if (request === productionMain) throw Error("Production main is forbidden in this fixture");
  return Reflect.apply(load, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0;
const noNetwork = () => { networkCalls++; throw Error("Real network is forbidden in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const transport = require(name); transport.request = noNetwork; transport.get = noNetwork; }
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) processes[name] = () => { processStarts++; throw Error("Child processes are forbidden in this fixture"); };
const compiled = file => require(path.join(repo, "dist-electron", file));
const Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const { XinyingDatabase } = compiled("core/database.js"), { XinyingService } = compiled("core/service.js");
const { createAppPaths } = compiled("core/paths.js"), { inspectDatabaseMigrationCheckpoint } = compiled("core/database-migration.js");
const { AiStore } = compiled("main/ai/store.js"), { AiDirectorService } = compiled("main/ai/service.js"), { AiRuntime } = compiled("main/ai/runtime.js");
const paths = createAppPaths(path.join(temporary, "pro-data"));
const codec = { available: () => false, encrypt: () => { throw Error("No credentials"); }, decrypt: () => { throw Error("No credentials"); } };
let database, director;
const hashFile = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
async function start() {
  database = new XinyingDatabase(paths.databasePath);
  const core = new XinyingService(database, paths), store = new AiStore(database, codec);
  director = new AiDirectorService(store, new AiRuntime(path.join(paths.dataDir, "ai-director")), undefined, core);
  return { core, store };
}
async function stop() { if (director) { await director.shutdown(); director = null; } if (database) { database.close(); database = null; } }

(async () => {
  try {
    let { core, store } = await start();
    const conversation = store.create().conversation, messageId = randomUUID(), attachmentId = randomUUID();
    store.update(conversation.id, { draft: "Synthetic local prompt must survive migration" });
    const attachmentDirectory = path.join(paths.dataDir, "ai-chat-attachments", messageId); fs.mkdirSync(attachmentDirectory, { recursive: true });
    const attachment = path.join(attachmentDirectory, `${attachmentId}.txt`); fs.writeFileSync(attachment, "synthetic attachment bytes; not an API key");
    const attachmentHash = hashFile(attachment);
    const originalMessage = { id: messageId, conversationId: conversation.id, role: "user", text: "Keep this original message", status: "completed", createdAt: new Date().toISOString() };
    store.saveMessage(originalMessage);
    const generationReceipt = { id: "synthetic-generation", status: "attention", error: "Unknown paid receipt, never replay" };
    const transcriptionReceipt = { receipt: { requestId: "synthetic-transcription", status: "unknown", segments: [{ status: "unknown", text: "Previously saved transcript" }] } };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(generationReceipt.id, conversation.id, "synthetic-plan", 1, "synthetic-project", "attention", JSON.stringify(generationReceipt), "{}");
    database.db.prepare("INSERT INTO ai_audio_transcriptions VALUES (?, ?, ?)")
      .run("synthetic-transcription", conversation.id, JSON.stringify(transcriptionReceipt));
    database.db.exec("DROP TABLE ai_creative_context"); // Isolated fixture simulates an older installation.
    await stop();

    ({ core, store } = await start());
    const saved = database.migrationCheckpoint; assert.ok(saved); assert.equal(saved.scope, "ai-creative-context");
    assert.equal(saved.coverage, "sqlite-only"); assert.deepEqual(inspectDatabaseMigrationCheckpoint(saved.directory), saved);
    const snapshot = new Sqlite(path.join(saved.directory, "database.sqlite3"), { readonly: true, fileMustExist: true });
    try {
      assert.equal(snapshot.prepare("SELECT name FROM sqlite_schema WHERE name = 'ai_creative_context'").get(), undefined);
      assert.equal(JSON.parse(snapshot.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id).data_json).draft, "Synthetic local prompt must survive migration");
      assert.equal(snapshot.prepare("SELECT data_json FROM ai_messages WHERE id = ?").get(messageId).data_json, JSON.stringify(originalMessage));
      assert.equal(snapshot.prepare("SELECT data_json FROM ai_generation_submissions WHERE id = ?").get(generationReceipt.id).data_json, JSON.stringify(generationReceipt));
      assert.equal(snapshot.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get("synthetic-transcription").data_json, JSON.stringify(transcriptionReceipt));
    } finally { snapshot.close(); }
    assert.equal(hashFile(attachment), attachmentHash); assert.equal(core.listJobs().length, 0);
    assert.deepEqual(fs.readdirSync(saved.directory).sort(), ["database.sqlite3", "manifest.json"]);

    assert.throws(() => database.migrateSchema("synthetic-failure", () => {
      database.db.exec("CREATE TABLE forbidden_partial_upgrade (id TEXT); UPDATE ai_generation_submissions SET status = 'running'");
      throw Error("fixture migration failure");
    }), /fixture migration failure/);
    assert.equal(database.db.prepare("SELECT name FROM sqlite_schema WHERE name = 'forbidden_partial_upgrade'").get(), undefined);
    assert.equal(database.db.prepare("SELECT status FROM ai_generation_submissions WHERE id = ?").get(generationReceipt.id).status, "attention");
    await stop();

    ({ core, store } = await start());
    assert.equal(database.migrationCheckpoint, null); // No new schema/data migration.
    assert.equal(store.getConversation(conversation.id).draft, "Synthetic local prompt must survive migration");
    assert.deepEqual(store.get(conversation.id).messages.find(message => message.id === messageId), originalMessage);
    assert.equal(database.db.prepare("SELECT data_json FROM ai_generation_submissions WHERE id = ?").get(generationReceipt.id).data_json, JSON.stringify(generationReceipt));
    assert.equal(database.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get("synthetic-transcription").data_json, JSON.stringify(transcriptionReceipt));
    assert.equal(hashFile(attachment), attachmentHash); assert.equal(core.listJobs().length, 0);
    assert.equal(networkCalls, 0); assert.equal(processStarts, 0);
    const report = { runtime: { electron: process.versions.electron ?? null, node: process.versions.node, platform: process.platform, arch: process.arch },
      guardedSchemaUpgrade: true, readOnlySnapshotVerified: true, partialMigrationRolledBack: true, restartPreservedNewerReceipts: true,
      localDraftAndMessagePreserved: true, externalAttachmentUnchangedButNotBackedUp: true,
      unknownGenerationReceiptPreserved: true, unknownTranscriptionReceiptPreserved: true, jobs: core.listJobs().length, networkCalls, processStarts,
      checkpoint: { scope: saved.scope, coverage: saved.coverage, restorePolicy: saved.restorePolicy, bytes: saved.bytes, sha256: saved.sha256, schemaSha256: saved.schemaSha256 } };
    await stop(); process.stdout.write(`${JSON.stringify(report)}\n`);
  } finally { await stop(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
