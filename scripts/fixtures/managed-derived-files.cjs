const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash, randomUUID } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-managed-derived-runtime-/);
const load = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(load, this, [request, ...args]);
};
let networkCalls = 0, processStarts = 0, scriptCloses = 0, activeScripts = 0;
const scriptExits = [], approvedScript = "process.stdout.write('synthetic-history-source-ok');\n";
let allowedScriptSource;
const noNetwork = () => { networkCalls++; throw Error("Network is forbidden in this fixture"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = noNetwork; network.get = noNetwork; }
const net = require("node:net"); net.connect = noNetwork; net.createConnection = noNetwork;
const subprocess = require("node:child_process");
const actualSpawn = subprocess.spawn;
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) subprocess[name] = () => { processStarts++; throw Error("Other subprocesses are forbidden in this fixture"); };
// Exactly one actual production-runner child is permitted. Its only source
// writes a fixed stdout literal: no imports, filesystem, network or paid work.
// This is synthetic fixture approval, never restoration/replay of a script.
subprocess.spawn = (executable, args, options) => {
  processStarts++;
  assert.equal(processStarts, 1); assert.equal(executable, fs.realpathSync(process.execPath));
  assert.equal(args.length, 1); assert.equal(path.dirname(args[0]), allowedScriptSource);
  assert.match(path.basename(args[0]), /^\.xinying-script-[0-9a-f-]{36}\.cjs$/);
  assert.equal(fs.readFileSync(args[0], "utf8"), approvedScript);
  assert.equal(options.cwd, allowedScriptSource); assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
  assert.equal(options.env.PATH, ""); assert.equal(options.env.ELECTRON_RUN_AS_NODE, "1");
  assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
  assert.equal(path.dirname(path.dirname(options.env.USERPROFILE)), path.join(temporary, "data/ai-script-runs"));
  assert.ok(Object.keys(options.env).every(name => ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "ELECTRON_RUN_AS_NODE"].includes(name)));
  const child = Reflect.apply(actualSpawn, subprocess, [executable, args, options]); activeScripts++;
  child.once("close", (code, signal) => { scriptCloses++; activeScripts--; scriptExits.push({ code, signal }); });
  return child;
};
const compiled = file => require(path.join(repo, "dist-electron", file));
const { XinyingDatabase } = compiled("core/database.js"), { XinyingService } = compiled("core/service.js"), { createAppPaths } = compiled("core/paths.js");
const { AiStore } = compiled("main/ai/store.js"), { AiWorkspaceService } = compiled("main/ai/workspace.js");
const { AiAttachmentService } = compiled("main/ai/attachments.js"), { AiAttachmentArchive } = compiled("main/ai/attachment-archive.js");
const { AiGenerationPlanService } = compiled("main/ai/generation-plan.js");
const { createManagedDataBackup, inspectManagedDataBackup, previewManagedBackupFileReferences, stageManagedDataRecovery } = compiled("main/managed-data-backup.js");
const { selectManagedFileRebindReferences } = compiled("main/managed-file-rebind.js");
const Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const data = path.join(temporary, "data"), source = path.join(temporary, "source"), backup = path.join(temporary, "backup"), held = path.join(temporary, "held");
const control = { assertIdle() {}, signal: new AbortController().signal };
let database, archive, workspace, textConfirmations = 0, scriptConfirmations = 0;

(async () => {
  try {
    fs.mkdirSync(source); const textFile = path.join(source, "private-script.txt"), imageFile = path.join(source, "private-reference.png");
    fs.writeFileSync(textFile, "\ufeff合成宣传片脚本\r\n不上传模型或平台。\n");
    fs.writeFileSync(imageFile, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VJkAAAAASUVORK5CYII=", "base64"));
    const paths = createAppPaths(data); database = new XinyingDatabase(paths.databasePath); const core = new XinyingService(database, paths);
    const project = core.createProject({ name: "synthetic project", prompt: "private-prompt\r\n", platformWorkspaceId: "fixture-space", platformProjectId: "fixture-project",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture&sessionId=fixture-session" });
    const store = new AiStore(database, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    const conversation = store.create(project.id).conversation;
    workspace = new AiWorkspaceService(store, database); workspace.grant(conversation.id, { root: source, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const attachments = new AiAttachmentService(store, workspace); attachments.add(conversation.id, [textFile]);
    archive = new AiAttachmentArchive(store, workspace); const items = attachments.forSend(conversation.id), messageId = randomUUID();
    const prepared = await archive.stage(conversation.id, messageId, items, control.signal, () => {
      assert.deepEqual(attachments.forSend(conversation.id), items);
      assert.equal(workspace.fileInfo(conversation.id, textFile).version, items[0].sourceVersion);
    });
    const message = { id: messageId, conversationId: conversation.id, role: "user", text: "private-message", attachments: prepared.attachments, status: "completed", createdAt: new Date().toISOString() };
    prepared.commit(() => store.saveMessage(message)); prepared.discard();
    core.addReferences(project.id, [imageFile]);
    const plans = new AiGenerationPlanService(store, workspace, core), workbenchId = plans.workbench.capture(conversation.id, "before-plan");
    const workbench = store.generationWorkbenchBackup(conversation.id, workbenchId);
    const originalTextBytes = fs.readFileSync(textFile);
    workspace.grant(conversation.id, { root: source, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    workspace.setTextConfirmation(async input => { textConfirmations++; assert.equal(input.path, textFile); return true; });
    const changed = await workspace.editText(conversation.id, { path: textFile, text: "本轮合成新脚本\n", expectedVersion: workspace.read(conversation.id, textFile).version });
    assert.equal(changed.changed, true); assert.match(changed.backupId, /^[0-9a-f-]{36}$/); assert.equal(textConfirmations, 1);
    const scriptFile = path.join(source, "private-runner.cjs"), requestId = randomUUID();
    fs.writeFileSync(scriptFile, approvedScript); allowedScriptSource = source;
    workspace.grant(conversation.id, { root: source, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    workspace.setScriptConfirmation(async input => {
      scriptConfirmations++; assert.equal(input.requestId, requestId); assert.equal(input.path, scriptFile);
      assert.equal(input.sourcePreview, approvedScript); return true;
    });
    const scriptInput = { requestId, path: scriptFile, cwd: source, expectedVersion: workspace.read(conversation.id, scriptFile).version, args: [], timeoutMs: 5000 };
    const scriptReceipt = await workspace.runScript(conversation.id, scriptInput);
    assert.equal(scriptReceipt.status, "completed"); assert.equal(scriptReceipt.exitCode, 0);
    assert.equal(scriptReceipt.stdout, "synthetic-history-source-ok"); assert.equal(scriptConfirmations, 1);
    assert.deepEqual(await workspace.runScript(conversation.id, scriptInput), scriptReceipt);
    assert.equal(scriptConfirmations, 1); assert.equal(processStarts, 1); assert.equal(scriptCloses, 1); assert.equal(activeScripts, 0);
    workspace.grant(conversation.id, { root: source, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await workspace.drainPending();
    const attachmentRelative = `ai-chat-attachments/${messageId}/${items[0].id}.txt`;
    const workbenchRelative = `ai-workbench-backups/${workbenchId}/${workbench.value.mediaCopies[0].fileName}`;
    const textRelative = `ai-file-history/${changed.backupId}.txt`, scriptRelative = `ai-script-runs/${requestId}/source.cjs`;
    assert.deepEqual(fs.readFileSync(path.join(data, ...textRelative.split("/"))), originalTextBytes);
    assert.equal(fs.readFileSync(path.join(data, ...scriptRelative.split("/")), "utf8"), approvedScript);
    const originalHashes = new Map([attachmentRelative, workbenchRelative, textRelative, scriptRelative].map(relative => [relative, hash(path.join(data, ...relative.split("/")))]));
    const recordsBefore = database.db.prepare("SELECT data_json FROM ai_messages ORDER BY rowid").all();
    const workbenchBefore = database.db.prepare("SELECT data_json FROM ai_generation_plan_backups ORDER BY rowid").all();
    const historyTables = ["ai_text_backups", "ai_script_runs", "ai_file_access", "ai_file_operations", "ai_conversations"];
    const historyBefore = Object.fromEntries(historyTables.map(table => [table, database.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
    const summary = await createManagedDataBackup(data, backup, control);
    const backupDatabaseHash = hash(path.join(backup, "payload/xinying.sqlite3"));
    // Retain the original source bytes at another name. The selected backup
    // projection must never depend on the later state of external/live files.
    fs.renameSync(textFile, `${textFile}.kept`); fs.renameSync(imageFile, `${imageFile}.kept`); fs.renameSync(scriptFile, `${scriptFile}.kept`);
    assert.match((await archive.preview(conversation.id, messageId, items[0].id)).file.text, /合成宣传片/);
    // The archive preview above logs its read. Preserve the exact snapshot
    // history captured BEFORE that later live operation, not the live rows.
    const laterLiveAccess = database.db.prepare("SELECT COUNT(*) AS n FROM ai_file_access").get().n;
    assert.ok(laterLiveAccess >= historyBefore.ai_file_access.length);
    const preview = await previewManagedBackupFileReferences(backup, summary.token, held, control);
    const derived = preview.references.filter(item => item.location === "derived-copy");
    assert.equal(derived.length, 4); assert.equal(fs.existsSync(held), false);
    assert.equal(preview.coverage.length, 18);
    for (const table of historyTables.slice(0, 4)) assert.ok(preview.coverage.some(item => item.source === table && item.state === "present"));
    assert.deepEqual(derived.map(item => item.relativePath).sort(), [...originalHashes.keys()].sort());
    for (const item of derived) {
      assert.equal(item.status, "verified-file"); assert.equal(item.evidence, "database-content-and-manifest");
      assert.equal(item.disposition, "preserve-history-use-separate-resolution");
      assert.throws(() => selectManagedFileRebindReferences(preview, { previewToken: preview.token, referenceTokens: [item.selectionToken] }));
    }
    for (const privateText of [source, "private-script", "private-reference", "private-runner", "private-prompt", "private-message", "合成宣传片", approvedScript, "synthetic-history-source-ok"]) assert.ok(!JSON.stringify(preview).includes(privateText));
    const staged = await stageManagedDataRecovery(backup, held, summary.token, control);
    for (const item of derived) assert.equal(hash(item.proposedPath), originalHashes.get(item.relativePath));
    assert.throws(() => new XinyingDatabase(path.join(held, "xinying.sqlite3")), /待核对/);
    const copied = new Sqlite(path.join(held, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    try {
      assert.deepEqual(copied.prepare("SELECT data_json FROM ai_messages ORDER BY rowid").all(), recordsBefore);
      assert.deepEqual(copied.prepare("SELECT data_json FROM ai_generation_plan_backups ORDER BY rowid").all(), workbenchBefore);
      for (const table of historyTables) assert.deepEqual(copied.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), historyBefore[table]);
      assert.equal(copied.pragma("integrity_check", { simple: true }), "ok"); assert.deepEqual(copied.pragma("foreign_key_check"), []);
    } finally { copied.close(); }
    assert.equal(hash(path.join(backup, "payload/xinying.sqlite3")), backupDatabaseHash);
    assert.deepEqual(await inspectManagedDataBackup(backup, control), summary);
    // A byte-valid snapshot is not enough: preserve and diagnose a genuine
    // metadata ownership mismatch and a missing implicit workbench original.
    const record = JSON.parse(database.db.prepare("SELECT data_json FROM ai_attachment_archives").get().data_json);
    record.attachment.name = "different.txt";
    database.db.prepare("UPDATE ai_attachment_archives SET data_json = ?").run(JSON.stringify(record));
    const oldCopy = path.join(data, ...workbenchRelative.split("/")); fs.renameSync(oldCopy, `${oldCopy}.kept`);
    const diagnostic = path.join(temporary, "diagnostic-backup"), diagnosticSummary = await createManagedDataBackup(data, diagnostic, control);
    const diagnosed = await previewManagedBackupFileReferences(diagnostic, diagnosticSummary.token, path.join(temporary, "never-created"), control);
    const issues = diagnosed.references.filter(item => item.location === "derived-copy");
    assert.equal(issues.find(item => item.source === "ai_attachment_archives").status, "identity-mismatch");
    assert.equal(issues.find(item => item.source === "ai_generation_plan_backups").status, "missing-original");
    assert.ok(issues.filter(item => ["ai_attachment_archives", "ai_generation_plan_backups"].includes(item.source)).every(item => !item.proposedPath));
    assert.ok(issues.filter(item => ["ai_text_backups", "ai_script_runs"].includes(item.source)).every(item => item.status === "verified-file"));
    assert.equal(diagnosed.permitsActivation, false); assert.equal(fs.existsSync(path.join(temporary, "never-created")), false);
    const validAgain = await previewManagedBackupFileReferences(backup, summary.token, path.join(temporary, "another-new-location"), control);
    assert.ok(validAgain.references.filter(item => item.location === "derived-copy").every(item => item.status === "verified-file"));
    assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 0);
    assert.equal(networkCalls, 0); assert.equal(processStarts, 1); assert.equal(scriptCloses, 1); assert.equal(activeScripts, 0);
    assert.deepEqual(scriptExits, [{ code: 0, signal: null }]);
    await workspace.drainPending();
    database.close(); database = undefined;
    const reopened = new Sqlite(paths.databasePath, { readonly: true, fileMustExist: true });
    try {
      assert.deepEqual(reopened.prepare("SELECT data_json FROM ai_messages ORDER BY rowid").all(), recordsBefore);
      for (const table of historyTables.filter(table => table !== "ai_file_access")) assert.deepEqual(reopened.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), historyBefore[table]);
    }
    finally { reopened.close(); }
    process.stdout.write(`${JSON.stringify({ runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      realArchiveAndWorkbenchCopies: 2, realTextHistoryCopies: 1, realScriptSourceCopies: 1, totalDerivedCopies: 4, knownSourceTables: preview.coverage.length,
      textConfirmations, scriptConfirmations, scriptCloses, scriptExits, activeScripts, scriptSourceExecution: "one fixed synthetic stdout-only script through actual production runner; never replayed by backup or staging",
      originalBytesVerified: true, externalSourcesUnavailableWithoutFallback: true, exactStoredMetadataPreserved: true,
      ownershipMismatchDiagnosed: true, missingDerivedOriginalDiagnosed: true, historicalCopiesNotMutable: true, heldCandidateNotActivated: true,
      noCandidateCreatedByPreview: true, snapshotUnaffectedByLaterLiveChanges: true, privatePathsAndPayloadNotReturned: true,
      sqliteReopened: true, integrityAndForeignKeysValid: true, networkCalls, processStarts, jobs: 0, activation: staged.activation, permitsActivation: false })}\n`);
  } finally { await workspace?.drainPending(); if (database?.db.open) database.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
