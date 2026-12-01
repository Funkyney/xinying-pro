// Node-mode Electron fixture: actual filesystem/service/SQLite, synthetic
// approval only. Never imports production main, account or user settings.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function main() {
  const [root, destination, nonce] = process.argv.slice(2);
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, '1');
  for (const candidate of [root, destination]) {
    assert.ok(path.isAbsolute(candidate)); assert.equal(fs.realpathSync(candidate), candidate);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(candidate, 'fixture-identity.json'), 'utf8')),
      { kind: 'xinying-file-volumes', nonce });
  }
  assert.notEqual(path.parse(root).root.toLowerCase(), path.parse(destination).root.toLowerCase());
  let network = 0, subprocesses = 0;
  const noNetwork = () => { network++; throw Error('Network forbidden in filesystem fixture'); };
  for (const protocol of ['node:http', 'node:https']) {
    const module = require(protocol); module.request = noNetwork; module.get = noNetwork;
  }
  global.fetch = noNetwork;
  const child = require('node:child_process');
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[name] = () => { subprocesses++; throw Error('Subprocess forbidden'); };
  const repo = path.resolve(__dirname, '../..');
  const { XinyingDatabase } = require(path.join(repo, 'dist-electron/core/database.js'));
  const { AiStore } = require(path.join(repo, 'dist-electron/main/ai/store.js'));
  const { AiWorkspaceService } = require(path.join(repo, 'dist-electron/main/ai/workspace.js'));
  const closeDiagnostics = [], open = fs.promises.open.bind(fs.promises);
  const stamp = stat => ({ dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, mode: stat.mode });
  fs.promises.open = async (file, flags, mode) => {
    const handle = await open(file, flags, mode);
    if (path.dirname(String(file)) === destination && path.basename(String(file)).endsWith('-target.bin') && flags === 'wx+') {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        const before = stamp(fs.fstatSync(handle.fd)); await close();
        const after = stamp(fs.lstatSync(file));
        closeDiagnostics.push({ file: path.basename(String(file)), before, after });
      };
    }
    return handle;
  };
  const local = path.join(root, 'content'); fs.mkdirSync(local);
  const adapter = { available: () => false, encrypt: value => value, decrypt: value => value };
  const databasePath = path.join(root, 'fixture.sqlite3');
  let db = new XinyingDatabase(databasePath), workspace;
  let confirmations = 0;
  const cases = [], receipts = [];
  try {
    const store = new AiStore(db, adapter);
    const id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, db);
    workspace.grant(id, { root: local, mode: 'full-access', cloudAnalysis: false, platformUpload: false });
    workspace.setFileOperations({ confirm: async input => {
      assert.ok(['copy', 'move', 'rename'].includes(input.action));
      assert.ok([local, destination].includes(path.dirname(input.path)));
      assert.ok([local, destination].includes(path.dirname(input.destination)));
      confirmations++; return true;
    }, trash: async () => { throw Error('Native trash forbidden in file-volume fixture'); } });
    for (const [name, action, from, to, bytes] of [
      ['copy-local-to-external', 'copy', local, destination, 2 * 1024 * 1024 + 17],
      ['move-local-to-external', 'move', local, destination, 1024 * 1024 + 3],
      ['rename-external', 'rename', destination, destination, 65539],
      ['copy-external-to-local', 'copy', destination, local, 1024 * 1024 + 7],
      ['copy-empty-to-external', 'copy', local, destination, 0],
    ]) {
      const source = path.join(from, `${name}-source.bin`), target = path.join(to, `${name}-target.bin`);
      fs.writeFileSync(source, Buffer.alloc(bytes, 71), { flag: 'wx' });
      const sourceHash = hash(source);
      const request = { requestId: randomUUID(), action, path: source, destination: target, expectedVersion: workspace.fileInfo(id, source).version };
      const result = await workspace.organizeFile(id, request);
      const repeated = await workspace.organizeFile(id, request);
      assert.deepEqual(repeated, result, 'Do not replay an existing request');
      const entry = { name, action, bytes, status: result.status, message: result.message,
        sourceRetained: fs.existsSync(source), targetPresent: fs.existsSync(target),
        bytesMatch: fs.existsSync(target) && hash(target) === sourceHash };
      cases.push(entry); receipts.push({ id, request, result });
      if (result.status === 'completed') {
        assert.equal(entry.bytesMatch, true); assert.equal(entry.sourceRetained, action === 'copy');
      } else assert.equal(entry.sourceRetained, true, 'Failed publication must preserve source');
    }
    assert.equal(confirmations, cases.length);
    await workspace.drainPending(); db.close();
    db = new XinyingDatabase(databasePath);
    workspace = new AiWorkspaceService(new AiStore(db, adapter), db);
    for (const item of receipts) assert.deepEqual(await workspace.organizeFile(item.id, item.request), item.result);
    assert.equal(confirmations, cases.length);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS count FROM jobs').get().count, 0);
    return { ok: cases.every(item => item.status === 'completed'), cases, confirmations, closeDiagnostics,
      sqliteReopened: true, sameRequestNotReplayed: true, network, subprocesses,
      productionMainStarted: false, installedProfileAccessed: false, credentialsRead: false,
      nativeConfirmationIsSynthetic: true, nativeConfirmationUiVerified: false,
      modelCalls: 0, platformCalls: 0, actualMacVerified: false, fullGoalComplete: false };
  } finally { await workspace?.drainPending(); db.close(); }
}
main().then(result => { console.log(JSON.stringify(result)); process.exitCode = result.ok ? 0 : 2; })
  .catch(error => { console.error(error.stack); process.exitCode = 1; });
