const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash, randomUUID } = require("node:crypto"), Module = require("node:module");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-managed-backup-runtime-/);
const load = Module._load;
Module._load = function (request, ...args) {
  if (request === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return Reflect.apply(load, this, [request, ...args]);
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
const { createManagedDataBackup, inspectManagedDataBackup, stageManagedDataRecovery } = compiled("main/managed-data-backup.js");
const { MANAGED_RECOVERY_HOLD } = compiled("core/recovery-hold.js");
const { captureRendererRecovery, RENDERER_RECOVERY_FILE } = compiled("shared/renderer-recovery.js");
const Sqlite = require(require.resolve("better-sqlite3", { paths: [repo] }));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const data = path.join(temporary, "synthetic-data"), backup = path.join(temporary, "backup"), recovery = path.join(temporary, "recovery");
const control = { assertIdle() {}, signal: new AbortController().signal };
let database;

(async () => {
  try {
    database = new XinyingDatabase(createAppPaths(data).databasePath);
    const store = new AiStore(database, { available: () => false, encrypt: () => { throw Error("No credentials"); }, decrypt: () => { throw Error("No credentials"); } });
    const conversation = store.create().conversation;
    store.update(conversation.id, { draft: "Synthetic director draft must survive" });
    const receipt = { id: "unknown-generation", status: "attention", error: "Unknown paid receipt: never replay" };
    database.db.prepare("INSERT INTO ai_generation_submissions VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(receipt.id, conversation.id, "synthetic-plan", 1, "synthetic-project", "attention", JSON.stringify(receipt), "{}");
    const attachmentId = randomUUID(), messageId = randomUUID();
    const paths = [`ai-chat-attachments/${messageId}/${attachmentId}.png`, "ai-director/engine/skills/seedance-20/SKILL.md",
      "ai-director/engine/skills/seedance-20/references/director.md", "ai-director/skill-versions/seedance-20/prior/SKILL.md", "ai-file-history/original.txt",
      "outputs/original.mov", "ai-director/engine/sessions/2026/thread.jsonl"];
    const originals = new Map();
    for (const relative of paths) {
      const file = path.join(data, ...relative.split("/")); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `synthetic original:${relative}`); originals.set(relative, hash(file));
    }
    // Only names and directory boundaries may be observed; never open these
    // synthetic stand-ins, just as production credentials must not be read.
    fs.writeFileSync(path.join(data, "ai-director/engine/auth.json"), "forbidden synthetic credential");
    fs.writeFileSync(path.join(data, "browser-profile/forbidden"), "forbidden synthetic browser data");
    const forbidden = [path.join(data, "ai-director/engine/auth.json"), path.join(data, "browser-profile/forbidden")];
    const originalOpen = fs.promises.open.bind(fs.promises);
    fs.promises.open = async function (file, ...args) { assert.ok(!forbidden.includes(String(file)), "Must never open credentials"); return originalOpen(file, ...args); };
    const summary = await createManagedDataBackup(data, backup, control);
    assert.equal(JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8")).version, 1);
    assert.deepEqual(await inspectManagedDataBackup(backup, control), summary);
    assert.throws(() => new XinyingDatabase(path.join(backup, "payload/xinying.sqlite3")), /待核对/);
    for (const [relative, expected] of originals) assert.equal(hash(path.join(backup, "payload", ...relative.split("/"))), expected);
    assert.equal(fs.existsSync(path.join(backup, "payload/browser-profile")), false);
    assert.equal(fs.existsSync(path.join(backup, "payload/ai-director/engine/auth.json")), false);

    // A newer live receipt must never be replaced by the old backup.
    database.db.prepare("UPDATE ai_generation_submissions SET status = 'completed' WHERE id = ?").run(receipt.id);
    let holdBeforeDatabase = false;
    const staged = await stageManagedDataRecovery(backup, recovery, summary.token, { ...control, assertIdle() {
      if (fs.existsSync(path.join(recovery, "xinying.sqlite3"))) { assert.ok(fs.existsSync(path.join(recovery, MANAGED_RECOVERY_HOLD))); holdBeforeDatabase = true; }
    } });
    assert.ok(holdBeforeDatabase); assert.equal(staged.activation, "review-required-no-replay");
    assert.throws(() => new XinyingDatabase(path.join(recovery, "xinying.sqlite3")), /待核对/);
    const restored = new Sqlite(path.join(recovery, "xinying.sqlite3"), { readonly: true, fileMustExist: true });
    try {
      assert.equal(restored.pragma("journal_mode", { simple: true }), "delete");
      assert.equal(restored.prepare("SELECT status FROM ai_generation_submissions WHERE id = ?").get(receipt.id).status, "attention");
      assert.equal(JSON.parse(restored.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id).data_json).draft, "Synthetic director draft must survive");
    } finally { restored.close(); }
    for (const [relative, expected] of originals) { assert.equal(hash(path.join(recovery, ...relative.split("/"))), expected); assert.equal(hash(path.join(data, ...relative.split("/"))), expected); }
    assert.equal(database.db.prepare("SELECT status FROM ai_generation_submissions WHERE id = ?").get(receipt.id).status, "completed");
    assert.equal(database.db.prepare("SELECT COUNT(*) AS count FROM jobs").get().count, 0);
    assert.equal(fs.existsSync(path.join(recovery, "xinying.sqlite3-wal")), false);
    assert.equal(fs.existsSync(path.join(recovery, "xinying.sqlite3-shm")), false);
    await assert.rejects(stageManagedDataRecovery(backup, path.join(temporary, "wrong-token"), "0".repeat(64), control), /选定版本/);
    assert.equal(fs.existsSync(path.join(temporary, "wrong-token")), false);
    const rendererSnapshot = captureRendererRecovery({ length: 1, key: () => "xinying:studio-handoff-pending:v1:fixture", getItem: () => 'opaque original request\r\n{"attempted":true}' });
    const v2 = path.join(temporary, "backup-v2"), v2stage = path.join(temporary, "recovery-v2");
    const v2summary = await createManagedDataBackup(data, v2, { ...control, rendererRecovery: rendererSnapshot });
    assert.equal(JSON.parse(fs.readFileSync(path.join(v2, "manifest.json"), "utf8")).version, 2);
    assert.deepEqual(await inspectManagedDataBackup(v2, control), v2summary);
    await stageManagedDataRecovery(v2, v2stage, v2summary.token, control);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(v2stage, RENDERER_RECOVERY_FILE), "utf8")), rendererSnapshot);
    assert.equal(fs.existsSync(path.join(data, RENDERER_RECOVERY_FILE)), false);
    assert.throws(() => new XinyingDatabase(path.join(v2stage, "xinying.sqlite3")), /待核对/);
    const forged = JSON.stringify({ ...rendererSnapshot, entries: [{ key: "xinying:portrait-compliance-v1", value: "confirmed" }] });
    fs.writeFileSync(path.join(v2, "payload", RENDERER_RECOVERY_FILE), forged);
    const v2manifest = JSON.parse(fs.readFileSync(path.join(v2, "manifest.json"), "utf8")), entry = v2manifest.entries.find(item => item.path === RENDERER_RECOVERY_FILE);
    v2manifest.bytes += Buffer.byteLength(forged) - entry.bytes; entry.bytes = Buffer.byteLength(forged); entry.sha256 = hash(path.join(v2, "payload", RENDERER_RECOVERY_FILE));
    fs.writeFileSync(path.join(v2, "manifest.json"), JSON.stringify(v2manifest, null, 2));
    await assert.rejects(inspectManagedDataBackup(v2, control), /界面恢复资料/);
    fs.appendFileSync(path.join(backup, "payload", ...paths[0].split("/")), "corruption");
    await assert.rejects(inspectManagedDataBackup(backup, control), /哈希或大小/);
    assert.equal(networkCalls, 0); assert.equal(processStarts, 0);
    const report = { runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch },
      originalFiles: originals.size, originalBytesVerified: true, databaseAndDraftVerified: true, unknownReceiptRetainedInHeldCopy: true,
      newerLiveReceiptNotOverwritten: true, credentialsExcludedWithoutOpening: true, noReadOnlySidecars: true, holdBeforeDatabase: true,
      ordinaryStartupBlocked: true, staleTokenRejectedBeforeCreation: true, corruptionRejected: true,
      legacyV1Verified: true, selectedRendererRecoveryStagedWithoutActivation: true, forgedRendererRecoveryRejectedWithMatchingHash: true,
      scope: staged.scope, activation: staged.activation, jobs: 0, networkCalls, processStarts };
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } finally { database?.close(); }
})().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
