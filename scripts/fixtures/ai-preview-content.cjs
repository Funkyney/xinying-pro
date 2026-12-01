// Actual packaged modules, confined synthetic Runtime, no production startup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const childProcess = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const [root, asar, version, executable] = process.argv.slice(2);
assert.ok(process.versions.electron); assert.equal(process.execPath, executable);
assert.match(version, /^0\.5\.0-local\.ai-client\.\d+$/);
assert.ok(path.isAbsolute(root) && path.isAbsolute(asar));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// The existing child fixture deliberately rejects every other directory prefix.
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xinying-official-runtime-process-'));
let runtimeCwd = temporary;
const source = path.join(root, 'scripts/fixtures/official-runtime-child.cjs');
const host = path.join(asar, 'dist-electron/main/official-mcp/runtime-host.js');
const originalSpawn = childProcess.spawn, children = [];
childProcess.spawn = (command, args, options) => {
  assert.equal(command, executable); assert.equal(args[0], host); assert.equal(args[1], source);
  assert.ok(['success', 'explicit-exit', 'held-parent'].includes(args[2])); assert.equal(args[3], temporary);
  assert.equal(options.cwd, runtimeCwd); assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe', 'ipc']);
  const child = originalSpawn(command, args, options), entry = { close: false, proof: null }; children.push(entry);
  child.once('close', () => { entry.close = true; }); child.on('message', value => { assert.equal(entry.proof, null); entry.proof = value; }); return child;
};
globalThis.fetch = async () => { throw Error('NO NETWORK'); };
async function until(condition, label) {
  const deadline = Date.now() + 10_000;
  while (!condition()) { if (Date.now() > deadline) throw Error('Not reached: ' + label); await delay(10); }
}
async function verifyPackagedContextRecovery() {
  // This is a fresh synthetic database, not the installed profile. All MCP
  // responses are injected; fetch remains denied for the whole fixture.
  const { XinyingDatabase } = require(path.join(asar, 'dist-electron/core/database.js'));
  const { XinyingService } = require(path.join(asar, 'dist-electron/core/service.js'));
  const { createAppPaths } = require(path.join(asar, 'dist-electron/core/paths.js'));
  const { OfficialMcpService } = require(path.join(asar, 'dist-electron/main/official-mcp/service.js'));
  const file = path.join(temporary, 'context-recovery.sqlite3');
  const database = new XinyingDatabase(file);
  const key = 'official_mcp_context_v1';
  const original = { context_ref: 'synthetic-original', project_id: 'synthetic-project', avp_session_id: 'synthetic-session', project_name: '合成原项目', mode: 'capability' };
  const renewed = { ...original, context_ref: 'synthetic-renewed' };
  let beforeProject, projectId;
  const calls = [];
  try {
    const service = new XinyingService(database, createAppPaths(path.join(temporary, 'recovery-data')));
    const project = service.createProject({ name: '合成草稿', prompt: '不得覆盖的合成提示词', platformUrl: 'https://blueaivideo.com/avpAgent?projectId=synthetic-project&sessionId=synthetic-session' });
    projectId = project.id; beforeProject = service.getProject(projectId);
    database.db.prepare('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(key, JSON.stringify(original), 'synthetic-before');
    const saved = () => database.db.prepare('SELECT value_json, updated_at FROM settings WHERE key = ?').get(key);
    let stage = 'mismatch';
    const official = new OfficialMcpService(service, {
      store: { read: () => ({ synthetic: true }), available: () => true }, connecting: false,
      connect: async () => { throw Error('NO OAUTH'); }, disconnect: () => { throw Error('NO OAUTH'); }, accessToken: async () => { throw Error('NO CREDENTIALS'); },
    }, {
      available: async () => true, install: async () => { throw Error('NO INSTALL'); }, upload: async () => { throw Error('NO UPLOAD'); },
    }, { reset: () => { throw Error('NO RESET'); }, callTool: async (name, args) => {
      calls.push([name, args]);
      assert.ok(['switch_context', 'get_current_context'].includes(name));
      assert.equal(Object.hasOwn(args, 'new_session'), false);
      return { active_context: stage === 'mismatch' ? { ...original, avp_session_id: 'synthetic-other-session' } : renewed };
    } });
    const before = saved(), mismatch = official.prepareContextRecovery();
    assert.equal(calls.length, 0); assert.equal(Object.hasOwn(mismatch, 'context_ref'), false);
    assert.equal(mismatch.projectId, original.project_id); assert.equal(mismatch.sessionId, original.avp_session_id);
    await assert.rejects(mismatch.restore(), { code: 'OFFICIAL_CONTEXT_MISMATCH' });
    assert.deepEqual(saved(), before); assert.equal(calls.length, 1); assert.equal((await official.status()).busy, false);
    stage = 'success'; const success = official.prepareContextRecovery();
    assert.equal(calls.length, 1); const result = await success.restore();
    assert.equal(result.remoteProjectId, original.project_id); assert.equal(result.sessionId, original.avp_session_id);
    assert.deepEqual(calls, [
      ['switch_context', { context_ref: original.context_ref, mode: 'capability' }],
      ['switch_context', { context_ref: original.context_ref, mode: 'capability' }],
      ['get_current_context', { context_ref: renewed.context_ref }],
    ]);
    assert.deepEqual(JSON.parse(saved().value_json), renewed);
    await assert.rejects(success.restore(), { code: 'OFFICIAL_CONTEXT_RECOVERY_CHANGED' });
    assert.equal(calls.length, 3); assert.equal((await official.status()).busy, false);
    assert.deepEqual(service.getProject(projectId), beforeProject); assert.equal(service.listJobs().length, 0);
  } finally { database.close(); }
  const reopened = new XinyingDatabase(file);
  try {
    assert.deepEqual(JSON.parse(reopened.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key).value_json), renewed);
    const service = new XinyingService(reopened, createAppPaths(path.join(temporary, 'recovery-data')));
    assert.deepEqual(service.getProject(projectId), beforeProject); assert.equal(service.listJobs().length, 0);
  } finally { reopened.close(); }
  return { actualPackagedService: true, localPreparationRequests: 0, mismatchPreservedBinding: true,
    exactIndependentReadback: true, oneUseConsent: true, workbenchPreserved: true, sqliteReopened: true,
    syntheticToolCalls: calls.length, realServiceCalls: 0, uploads: 0, generations: 0, nativeDialogVerified: false };
}
async function main() {
  assert.equal(JSON.parse(fs.readFileSync(path.join(asar, 'package.json'))).version, version);
  const modules = ['main/main', 'main/ai/request-payload', 'main/ai/api-bridge', 'main/ai/execution', 'main/ai/generation-plan', 'main/ai/generation-submission', 'main/ai/tool-server',
    'main/ai/service', 'main/ai/runtime', 'main/ai/workspace', 'main/ai/context-compaction', 'main/ai/ipc', 'main/ai/store', 'main/preload', 'shared/ipc', 'main/official-mcp/service', 'main/official-mcp/context-response', 'main/official-mcp/transport',
    'main/official-mcp/runtime', 'main/official-mcp/runtime-process', 'main/official-mcp/runtime-host', 'main/app-quit', 'shared/ai-contracts',
    'main/official-mcp/recovery-ipc', 'main/ipc-handlers', 'core/database', 'core/service', 'core/paths', 'shared/contracts'];
  const codeHashes = Object.fromEntries(modules.map(name => {
    const relative = `dist-electron/${name}.js`, hash = sha(fs.readFileSync(path.join(asar, relative)));
    assert.equal(hash, sha(fs.readFileSync(path.join(root, relative))), 'Stale package module: ' + name); return [relative, hash];
  }));
  // A short hand-maintained list can miss a freshly edited executor. Compare
  // the complete compiled tree as well, without executing production main or
  // inspecting the installed profile. These are generated build files only.
  const compiledFiles = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    assert.equal(item.isSymbolicLink(), false, 'Linked compiled file rejected');
    const file = path.join(directory, item.name);
    return item.isDirectory() ? compiledFiles(file) : [file];
  });
  for (const file of compiledFiles(path.join(root, 'dist-electron'))) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    const hash = sha(fs.readFileSync(file));
    assert.equal(sha(fs.readFileSync(path.join(asar, relative))), hash, 'Stale compiled file: ' + relative);
    codeHashes[relative] = hash;
  }
  const rendererAssets = fs.readdirSync(path.join(root, 'dist/assets')).filter(name => /\.(?:css|js)$/.test(name));
  assert.ok(rendererAssets.length > 0);
  for (const name of rendererAssets) assert.equal(sha(fs.readFileSync(path.join(asar, 'dist/assets', name))), sha(fs.readFileSync(path.join(root, 'dist/assets', name))));
  const { AI_MODEL } = require(path.join(asar, 'dist-electron/shared/ai-contracts.js')); assert.equal(AI_MODEL, 'gpt-6.1-sol');
  const { summarizeAiRequestPayload, numericAiRequestPayload } = require(path.join(asar, 'dist-electron/main/ai/request-payload.js'));
  const body = { model: AI_MODEL, input: [{ role: 'user', content: [{ type: 'input_text', text: '合成🙂' }] }] };
  const serialized = JSON.stringify(body), shape = summarizeAiRequestPayload(body, serialized);
  assert.equal(shape.bytes, Buffer.byteLength(serialized)); assert.equal(JSON.stringify(body), serialized);
  assert.deepEqual(numericAiRequestPayload({ ...shape, extra: 'discard' }), shape);
  const { generationContextForModel } = require(path.join(asar, 'dist-electron/main/ai/generation-plan.js'));
  const modelContext = { target: {}, project: { id: 'fixture', modelName: 'Seedance 2.5 全能参考' }, planRevision: 1, notes: [],
    plan: { manifest: { settings: { modelName: 'Seedance 2.5 全能参考(海外版)' } } } };
  const originalContext = JSON.stringify(modelContext);
  assert.deepEqual(generationContextForModel(modelContext, 'Seedance 2.5 全能参考', false, false).modelSelection,
    { source: 'saved-plan', modelName: 'Seedance 2.5 全能参考(海外版)', seedance25Edition: '海外版' });
  assert.equal(JSON.stringify(modelContext), originalContext);
  assert.deepEqual(generationContextForModel({ ...modelContext, plan: null }).modelSelection,
    { source: 'workbench', modelName: 'Seedance 2.5 全能参考', seedance25Edition: '国内版' });
  const contextRecovery = await verifyPackagedContextRecovery();
  const { OfficialRuntime } = require(path.join(asar, 'dist-electron/main/official-mcp/runtime.js'));
  const { AppQuitCoordinator } = require(path.join(asar, 'dist-electron/main/app-quit.js'));
  const runtime = new OfficialRuntime(temporary);
  runtimeCwd = runtime.installation.directory;
  assert.ok(runtimeCwd.startsWith(temporary + path.sep));
  fs.mkdirSync(runtimeCwd, { recursive: true });
  assert.equal(await runtime.run(source, ['success', temporary], '', 5000), '{"name":"合成🙂","material_id":42}');
  assert.deepEqual(children[0].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  assert.equal(await runtime.run(source, ['explicit-exit', temporary], '', 5000), 'explicit completion');
  assert.deepEqual(children[1].proof, { type: 'runtime-closed', started: 0, closed: 0, stopped: false });
  let settled = false;
  const outcome = runtime.run(source, ['held-parent', temporary], '', 2000)
    .then(() => { throw Error('Timeout accepted as success'); }, error => { settled = true; return error; });
  const events = [], coordinator = new AppQuitCoordinator({ prepare() { events.push('prepare'); }, drain: async () => { await runtime.drain(); events.push('drained'); },
    finalize() { assert.ok(children.every(child => child.close)); events.push('finalize'); }, quit() { events.push('quit'); }, failed() { events.push('failed'); } });
  coordinator.beforeQuit({ preventDefault() { events.push('prevented'); } });
  try {
    await until(() => fs.existsSync(path.join(temporary, 'descendant-started.json')), 'synthetic child alive');
    const pid = JSON.parse(fs.readFileSync(path.join(temporary, 'descendant-started.json'))).pid;
    assert.ok(Number.isSafeInteger(pid) && pid > 0); process.kill(pid, 0);
    assert.equal(settled, false); assert.equal(coordinator.canClose, false); assert.deepEqual(events, ['prevented', 'prepare']);
    assert.equal((await outcome).code, 'OFFICIAL_RUNTIME_TIMEOUT');
    assert.deepEqual(children[2].proof, { type: 'runtime-closed', started: 1, closed: 1, stopped: true });
    await until(() => events.at(-1) === 'quit', 'Runtime drain');
    assert.deepEqual(events, ['prevented', 'prepare', 'drained', 'finalize', 'quit']);
    await until(() => { try { process.kill(pid, 0); return false; } catch (error) { assert.equal(error.code, 'ESRCH'); return true; } }, 'child gone');
    assert.equal(fs.existsSync(path.join(temporary, 'release-descendant')), false);
    return { ok: true, verifiedAt: new Date().toISOString(), version, executable, codeHashes, rendererAssets, temporary,
      rendererMatched: true, contextRecovery, actualPackagedHostExecuted: true, packagedRuntimeDrainAndQuit: true, nativeChildGone: true,
      explicitExitProofObserved: true, utf8SplitPreserved: true, automaticReplays: 0, actualPackagedNumericProjection: true, actualPackagedEditionContext: true, exactModel: AI_MODEL,
      productionMainStarted: false, installedProfileRead: false, credentialsRead: false, officialRuntimeExecuted: false, realServiceCalls: 0, macDeviceVerified: false };
  } finally {
    if (!fs.existsSync(path.join(temporary, 'release-descendant'))) fs.writeFileSync(path.join(temporary, 'release-descendant'), 'synthetic cleanup', { flag: 'wx' });
    await outcome.catch(() => undefined);
  }
}
main().then(result => console.log(JSON.stringify(result)), error => { console.error(error); process.exitCode = 1; })
  .finally(() => { childProcess.spawn = originalSpawn; });
